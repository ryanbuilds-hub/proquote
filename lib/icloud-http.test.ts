import test from "node:test";
import assert from "node:assert/strict";
import { createIcloudFetch } from "./icloud-http";

test("follows iCloud shard redirects without changing the DAV request", async () => {
  const seen: Request[] = [];
  const transport: typeof fetch = async (input) => {
    const request = input as Request;
    seen.push(request);
    if (seen.length === 1) {
      return new Response(null, { status: 301, headers: { location: "https://p12-caldav.icloud.com/calendar/" } });
    }
    return new Response("ok");
  };
  const response = await createIcloudFetch(transport)("https://caldav.icloud.com/", {
    method: "PROPFIND",
    headers: { authorization: "Basic test" },
  });
  assert.equal(await response.text(), "ok");
  assert.equal(seen.length, 2);
  assert.equal(seen[1].method, "PROPFIND");
  assert.equal(seen[1].headers.get("authorization"), "Basic test");
  assert.equal(seen[1].redirect, "manual");
});

test("never sends credentials to a non-iCloud address, including redirects", async () => {
  let requests = 0;
  const transport: typeof fetch = async () => {
    requests += 1;
    return new Response(null, { status: 302, headers: { location: "https://example.com/steal" } });
  };
  const safeFetch = createIcloudFetch(transport);
  await assert.rejects(() => safeFetch("https://example.com/"));
  assert.equal(requests, 0);
  await assert.rejects(() => safeFetch("https://caldav.icloud.com/"));
  assert.equal(requests, 1);
  await assert.rejects(() => safeFetch("http://caldav.icloud.com/"));
  await assert.rejects(() => safeFetch("https://caldav.icloud.com.example.com/"));
});
