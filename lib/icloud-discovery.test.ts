import test from "node:test";
import assert from "node:assert/strict";
import { discoverIcloudCalendars, icloudBasicAuthorization } from "./icloud-discovery";

function response(href: string, properties: string): string {
  return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${properties}</d:prop>` +
    "<d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>";
}
function multistatus(content: string): Response {
  return new Response(
    `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${content}</d:multistatus>`,
    { status: 207, headers: { "content-type": "application/xml" } },
  );
}

test("discovers calendars without fetching their events", async () => {
  const requests: Request[] = [];
  const authorization = icloudBasicAuthorization("test@example.com", "app-password");
  const transport: typeof fetch = async (input) => {
    const request = input as Request;
    requests.push(request);
    if (requests.length === 1) {
      return multistatus(response("/", "<d:current-user-principal><d:href>/user</d:href></d:current-user-principal>"));
    }
    if (requests.length === 2) {
      return multistatus(response("/user", "<c:calendar-home-set><d:href>/user/calendars/</d:href></c:calendar-home-set>"));
    }
    return multistatus(
      response("/user/calendars/", "<d:resourcetype><d:collection/></d:resourcetype>") +
      response("/user/calendars/work/", "<d:displayname>Work</d:displayname><d:resourcetype><d:collection/><c:calendar/></d:resourcetype>"),
    );
  };
  assert.deepEqual(await discoverIcloudCalendars(authorization, transport), [
    { url: "https://caldav.icloud.com/user/calendars/work/", name: "Work" },
  ]);
  assert.equal(requests.length, 3);
  assert.ok(requests.every((request) => request.method === "PROPFIND" && request.headers.get("authorization") === authorization));
});

test("does not follow account paths to non-iCloud hosts", async () => {
  let requests = 0;
  const transport: typeof fetch = async () => {
    requests += 1;
    return multistatus(response("/", "<d:current-user-principal><d:href>https://example.com/user/</d:href></d:current-user-principal>"));
  };
  await assert.rejects(() => discoverIcloudCalendars("Basic test", transport));
  assert.equal(requests, 1);
});

test("rejects malformed credentials and failed discovery", async () => {
  assert.throws(() => icloudBasicAuthorization("name:other", "password"));
  assert.throws(() => icloudBasicAuthorization("name", "password\nextra"));
  const transport: typeof fetch = async () => new Response(null, { status: 401 });
  await assert.rejects(() => discoverIcloudCalendars("Basic test", transport));
});
