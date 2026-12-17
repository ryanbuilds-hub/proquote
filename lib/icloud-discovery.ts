import debug from "debug";
import { propfind, type DAVResponse } from "tsdav";
import { assertAppleCalendarUrl, createIcloudFetch } from "./icloud-http";

type CalendarChoice = { url: string; name: string };
const maxXmlBytes = 1024 * 1024;
const rootUrl = "https://caldav.icloud.com/";

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null;
}

function text(value: unknown): string | null {
  if (typeof value === "string") return value;
  const record = object(value);
  return record && typeof record._text === "string" ? record._text : null;
}

function property(response: DAVResponse, name: string, namespace: string): unknown {
  const stat = response.propStats?.find(
    (item) => item.ok && item.namespaces?.[name] === namespace,
  );
  return stat?.props[name];
}

function href(value: unknown): string | null {
  const element = object(value);
  return element ? text(element.href) : null;
}

function appleUrl(value: string, base: string, collection: boolean): string {
  const url = new URL(value, base);
  assertAppleCalendarUrl(url.toString());
  if (url.search || url.hash || (collection && !url.pathname.endsWith("/"))) {
    throw new Error("iCloud returned an invalid calendar address.");
  }
  return url.toString();
}

function boundedTransport(transport: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await transport(input, init);
    if (!response.body) return response;
    let bytes = 0;
    const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > maxXmlBytes) throw new Error("iCloud discovery response is too large.");
        controller.enqueue(chunk);
      },
    }));
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

export function icloudBasicAuthorization(username: string, password: string): string {
  if (
    !username || username.length > 254 || !password || password.length > 256 ||
    /[:\x00-\x1f\x7f]/.test(username) || /[\x00-\x1f\x7f]/.test(password)
  ) {
    throw new Error("Invalid iCloud account credentials.");
  }
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

export async function discoverIcloudCalendars(
  authorization: string,
  transport: typeof fetch = fetch,
): Promise<CalendarChoice[]> {
  if (!authorization || /[\r\n]/.test(authorization)) {
    throw new Error("Invalid iCloud authorization.");
  }
  if (debug.enabled("tsdav:request")) {
    throw new Error("Disable tsdav debug logging before connecting an iCloud calendar.");
  }
  const safeFetch = createIcloudFetch(boundedTransport(transport));
  const options = { headers: { authorization }, fetch: safeFetch, fetchOptions: { signal: AbortSignal.timeout(30_000) } };
  const principalResponse = await propfind({
    url: rootUrl, props: { "d:current-user-principal": {} }, depth: "0", ...options,
  });
  const principalHref = principalResponse.length === 1
    ? href(property(principalResponse[0], "currentUserPrincipal", "DAV:")) : null;
  if (!principalHref) throw new Error("Could not discover the iCloud calendar account.");
  const principalUrl = appleUrl(principalHref, rootUrl, false);
  const homeResponse = await propfind({
    url: principalUrl, props: { "c:calendar-home-set": {} }, depth: "0", ...options,
  });
  const homeHref = homeResponse.length === 1
    ? href(property(homeResponse[0], "calendarHomeSet", "urn:ietf:params:xml:ns:caldav")) : null;
  if (!homeHref) throw new Error("Could not discover the iCloud calendar home.");
  const homeUrl = appleUrl(homeHref, principalUrl, true);
  const responses = await propfind({
    url: homeUrl,
    props: { "d:displayname": {}, "d:resourcetype": {}, "c:supported-calendar-component-set": {} },
    depth: "1",
    ...options,
  });
  if (responses.length === 0 || responses.length > 200 || responses.some((response) => !response.ok)) {
    throw new Error("Could not list iCloud calendars.");
  }
  const calendars: CalendarChoice[] = [];
  const seen = new Set<string>();
  for (const response of responses) {
    const resource = object(property(response, "resourcetype", "DAV:"));
    if (!resource || !Object.hasOwn(resource, "calendar")) continue;
    const supported = object(property(response, "supportedCalendarComponentSet", "urn:ietf:params:xml:ns:caldav"));
    const components = supported?.comp;
    const componentList = Array.isArray(components) ? components : components ? [components] : [];
    if (componentList.length && !componentList.some((item) => object(object(item)?._attributes)?.name === "VEVENT")) {
      continue;
    }
    if (!response.href) throw new Error("iCloud returned a calendar without an address.");
    const url = appleUrl(response.href, homeUrl, true);
    if (seen.has(url)) throw new Error("iCloud returned duplicate calendar addresses.");
    seen.add(url);
    const name = text(property(response, "displayname", "DAV:"))?.trim();
    calendars.push({ url, name: name ? name.slice(0, 200) : "Unnamed calendar" });
  }
  return calendars;
}
