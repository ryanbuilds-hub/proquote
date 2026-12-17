const appleCalendarHost = /^(?:caldav|p[0-9]+-caldav)\.icloud\.com$/;
const redirectStatuses = new Set([301, 302, 307, 308]);

export function assertAppleCalendarUrl(value: string): void {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !appleCalendarHost.test(url.hostname) ||
    url.port ||
    url.username ||
    url.password
  ) {
    throw new Error("iCloud returned an unsupported calendar address.");
  }
}

export function createIcloudFetch(transport: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    let request = new Request(input, { ...init, redirect: "manual" });
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      assertAppleCalendarUrl(request.url);
      const retryRequest = request.clone();
      const response = await transport(request);
      if (!redirectStatuses.has(response.status)) return response;
      const location = response.headers.get("location");
      if (!location || redirects === 3) {
        throw new Error("iCloud calendar redirect could not be followed.");
      }
      const next = new URL(location, request.url).toString();
      assertAppleCalendarUrl(next);
      request = new Request(next, retryRequest);
    }
    throw new Error("Too many iCloud calendar redirects.");
  };
}
