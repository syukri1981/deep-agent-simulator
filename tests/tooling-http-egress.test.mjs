import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { Response } from "undici";
import { withEgressGuard, createPinnedLookup, tlsServername } from "../src/lib/tooling/http-egress.ts";
import { createHttpTools } from "../src/lib/tooling/adapters/http.ts";

const base = { method: "GET", headers: {}, timeoutMs: 2_000 };
const responseText = async (response, metadata) => ({ text: await response.text(), metadata });
const publicAddress = (hostname) => [{ address: hostname.includes("six") ? "2606:4700:4700::1111" : "8.8.8.8", family: hostname.includes("six") ? 6 : 4 }];

function fakeDispatcher(log, hostname, addresses) {
  const dispatcher = {
    hostname,
    addresses,
    destroyed: 0,
    closed: 0,
    async destroy() { dispatcher.destroyed += 1; },
    async close() { dispatcher.closed += 1; },
  };
  log.push(dispatcher);
  return dispatcher;
}

async function mockGuard(url, plan, options = {}) {
  const calls = [];
  const dispatchers = [];
  const lookups = [];
  let step = 0;
  const result = await withEgressGuard(url, options.request ?? base, async (response, metadata) => {
    calls.push({ consume: true, url: metadata.finalUrl.toString() });
    return options.consume ? options.consume(response, metadata) : responseText(response, metadata);
  }, {
    lookupAll: async (hostname) => {
      lookups.push(hostname);
      return options.addresses?.(hostname) ?? publicAddress(hostname);
    },
    dispatcherFactory: (hostname, addresses) => fakeDispatcher(dispatchers, hostname, addresses),
    fetchImpl: async (input, init) => {
      calls.push({
        url: input.toString(),
        method: init.method,
        headers: init.headers,
        body: init.body,
        redirect: init.redirect,
        signal: init.signal,
        dispatcher: init.dispatcher,
      });
      const item = plan[Math.min(step++, plan.length - 1)];
      if (item instanceof Error) throw item;
      if (typeof item === "function") return item(input, init);
      return new Response(item.body ?? "ok", { status: item.status ?? 200, headers: item.headers });
    },
  });
  return { result, calls, dispatchers, lookups };
}

test("pinned lookup never re-resolves and preserves DNS answers for Undici", async () => {
  const lookup = createPinnedLookup([{ address: "8.8.8.8", family: 4 }]);
  const all = await new Promise((resolve, reject) => lookup("example.test", { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses)));
  assert.deepEqual(all, [{ address: "8.8.8.8", family: 4 }]);
  const one = await new Promise((resolve, reject) => lookup("example.test", {}, (error, address, family) => error ? reject(error) : resolve({ address, family })));
  assert.deepEqual(one, { address: "8.8.8.8", family: 4 });
  assert.equal(tlsServername("example.test"), "example.test");
  assert.equal(tlsServername("::ffff:8.8.8.8"), undefined);
});

test("transport follows at most three redirects with a fresh lookup and dispatcher per hop", async () => {
  let intermediateCancellations = 0;
  const plan = [
    () => {
      const response = new Response("intermediate", { status: 302, headers: { location: "/one" } });
      const cancel = response.body.cancel.bind(response.body);
      response.body.cancel = async () => {
        intermediateCancellations += 1;
        return cancel();
      };
      return response;
    },
    { status: 307, headers: { location: "http://two.test/two" } },
    { status: 308, headers: { location: "/three" } },
    { body: "finished" },
  ];
  const { result, calls, dispatchers, lookups } = await mockGuard("http://one.test/start", plan);
  assert.equal(result.text, "finished");
  assert.equal(result.metadata.redirectCount, 3);
  assert.deepEqual(lookups, ["one.test", "one.test", "two.test", "two.test"]);
  assert.equal(dispatchers.length, 4);
  assert.equal(calls.filter((call) => call.consume).length, 1);
  assert.ok(dispatchers.every((dispatcher) => dispatcher.addresses.length === 1));
  const fetches = calls.filter((call) => !call.consume);
  assert.ok(fetches.every((call) => call.redirect === "manual"));
  assert.equal(new Set(fetches.map((call) => call.signal)).size, 1);
  assert.equal(new Set(fetches.map((call) => call.dispatcher)).size, 4);
  assert.equal(fetches[0].url, "http://one.test/start");
  assert.equal(intermediateCancellations, 1);
});

test("a fourth redirect is denied and no fourth lookup occurs", async () => {
  const plan = Array.from({ length: 5 }, (_, index) => ({ status: 302, headers: { location: `/${index}` } }));
  await assert.rejects(mockGuard("http://one.test/", plan), (error) => error.category === "denied" && /redirect/i.test(error.message));
  const lookups = [];
  const dispatchers = [];
  let step = 0;
  await assert.rejects(withEgressGuard("http://one.test/", base, responseText, {
    lookupAll: async (hostname) => { lookups.push(hostname); return publicAddress(hostname); },
    dispatcherFactory: (hostname, addresses) => fakeDispatcher(dispatchers, hostname, addresses),
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: `/${step++}` } }),
  }), (error) => error.category === "denied");
  assert.equal(lookups.length, 4);
  assert.equal(dispatchers.length, 4);
  assert.ok(dispatchers.every((dispatcher) => dispatcher.destroyed >= 1));
});

test("cross-origin redirects strip credentials but same-origin redirects retain them", async () => {
  const request = { ...base, headers: { Authorization: "Bearer secret", Cookie: "session=secret", "X-Test": "kept" } };
  const cross = await mockGuard("https://one.test/", [
    { status: 302, headers: { location: "https://two.test/path" } }, {},
  ], { request });
  assert.equal(cross.calls[0].headers.Authorization, "Bearer secret");
  assert.equal(cross.calls[1].headers.Authorization, undefined);
  assert.equal(cross.calls[1].headers.Cookie, undefined);
  assert.equal(cross.calls[1].headers["X-Test"], "kept");

  const same = await mockGuard("https://one.test/", [
    { status: 302, headers: { location: "/next" } }, {},
  ], { request });
  assert.equal(same.calls[1].headers.Authorization, "Bearer secret");
  assert.equal(same.calls[1].headers.Cookie, "session=secret");
});

test("redirect method and body semantics follow 301/302/303/307/308 rules", async () => {
  for (const status of [301, 302]) {
    const { calls } = await mockGuard("https://one.test/", [
      { status, headers: { location: "/next" } }, {},
    ], { request: { ...base, method: "POST", headers: { "Content-Type": "text/plain" }, body: "payload" } });
    assert.equal(calls[0].body, "payload");
    assert.equal(calls[1].method, "GET");
    assert.equal(calls[1].body, undefined);
    assert.equal(calls[1].headers["Content-Type"], undefined);
  }
  const put = await mockGuard("https://one.test/", [
    { status: 303, headers: { location: "/next" } }, {},
  ], { request: { ...base, method: "PUT", body: "payload" } });
  assert.equal(put.calls[1].method, "GET");
  const head = await mockGuard("https://one.test/", [
    { status: 303, headers: { location: "/next" } }, {},
  ], { request: { ...base, method: "HEAD" } });
  assert.equal(head.calls[1].method, "HEAD");
  for (const status of [307, 308]) {
    const kept = await mockGuard("https://one.test/", [
      { status, headers: { location: "/next" } }, {},
    ], { request: { ...base, method: "POST", body: "payload" } });
    assert.equal(kept.calls[1].method, "POST");
    assert.equal(kept.calls[1].body, "payload");
  }
});

test("HTTPS downgrade, mixed DNS, empty DNS, and production private override fail closed", async () => {
  await assert.rejects(mockGuard("https://one.test/", [{ status: 302, headers: { location: "http://two.test/" } }]), (error) => error.category === "denied");
  await assert.rejects(mockGuard("http://one.test/", [], { addresses: () => [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }] }), (error) => error.category === "denied");
  await assert.rejects(mockGuard("http://one.test/", [], { addresses: () => [] }), (error) => error.category === "denied");
  const old = { private: process.env.TOOL_HTTP_ALLOW_PRIVATE, node: process.env.NODE_ENV };
  process.env.TOOL_HTTP_ALLOW_PRIVATE = "1";
  process.env.NODE_ENV = "production";
  try {
    await assert.rejects(mockGuard("http://127.0.0.1/", []), (error) => error.category === "denied");
  } finally {
    if (old.private === undefined) delete process.env.TOOL_HTTP_ALLOW_PRIVATE; else process.env.TOOL_HTTP_ALLOW_PRIVATE = old.private;
    if (old.node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old.node;
  }
});

test("one deadline covers DNS, transport, and response consumption without leaking details", async () => {
  await assert.rejects(withEgressGuard("http://one.test/", { ...base, timeoutMs: 15 }, responseText, {
    lookupAll: () => new Promise((resolve) => setTimeout(() => resolve(publicAddress("one.test")), 100)),
  }), (error) => error.category === "timeout");

  await assert.rejects(withEgressGuard("http://one.test/", { ...base, timeoutMs: 15 }, responseText, {
    lookupAll: async () => publicAddress("one.test"),
    dispatcherFactory: () => ({ async destroy() {}, async close() {} }),
    fetchImpl: () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("socket secret")), 100)),
  }), (error) => error.category === "timeout");

  await assert.rejects(withEgressGuard("http://one.test/", { ...base, timeoutMs: 15 }, async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }, {
    lookupAll: async () => publicAddress("one.test"),
    dispatcherFactory: () => ({ async destroy() {}, async close() {} }),
    fetchImpl: async () => new Response("ok"),
  }), (error) => error.category === "timeout");

  await assert.rejects(withEgressGuard("http://one.test/", { ...base, timeoutMs: 15 }, responseText, {
    lookupAll: async () => publicAddress("one.test"),
    dispatcherFactory: () => ({
      async destroy() {},
      close: () => new Promise(() => {}),
    }),
    fetchImpl: async () => new Response("ok"),
  }), (error) => error.category === "timeout");

  await assert.rejects(mockGuard("http://one.test/", [new Error("sensitive://credential@internal")]), (error) => {
    assert.equal(error.category, "internal");
    assert.doesNotMatch(error.message, /sensitive|credential|internal/);
    return true;
  });
});

test("invalid, credentialed, private, and mapped-IPv6 redirect targets are revalidated", async () => {
  const cases = [
    ["http://[::1", "validation"],
    ["file:///etc/passwd", "validation"],
    ["https://user:password@two.test/", "validation"],
    ["http://127.0.0.1/", "denied"],
    ["http://[::ffff:127.0.0.1]/", "denied"],
    ["http://192.0.2.1/", "denied"],
  ];
  for (const [location, category] of cases) {
    const dispatchers = [];
    let lookups = 0;
    let cancellations = 0;
    await assert.rejects(withEgressGuard("https://one.test/", base, responseText, {
      lookupAll: async () => { lookups += 1; return publicAddress("one.test"); },
      dispatcherFactory: (hostname, addresses) => fakeDispatcher(dispatchers, hostname, addresses),
      fetchImpl: async () => {
        const response = new Response("denied intermediate", { status: 302, headers: { location } });
        const cancel = response.body.cancel.bind(response.body);
        response.body.cancel = async () => {
          cancellations += 1;
          return cancel();
        };
        return response;
      },
    }), (error) => error.category === category);
    assert.equal(cancellations, 1);
    assert.equal(lookups, 1);
    assert.equal(dispatchers.length, 1);
    assert.ok(dispatchers[0].destroyed >= 1);
  }
});

test("failed DNS performs exactly one lookup and no fetch or dispatcher", async () => {
  let lookups = 0;
  let fetches = 0;
  let dispatchers = 0;
  await assert.rejects(withEgressGuard("http://one.test/", base, responseText, {
    lookupAll: async () => { lookups += 1; throw new Error("private resolver detail"); },
    dispatcherFactory: () => { dispatchers += 1; return { async destroy() {}, async close() {} }; },
    fetchImpl: async () => { fetches += 1; return new Response("bad"); },
  }), (error) => error.category === "denied" && !/resolver/.test(error.message));
  assert.equal(lookups, 1);
  assert.equal(fetches, 0);
  assert.equal(dispatchers, 0);
});

test("adapters preserve approved URL, add final redirect metadata, bound bodies, and filter Set-Cookie", async () => {
  function dependencies(plan) {
    let step = 0;
    return {
      lookupAll: async () => publicAddress("public.test"),
      dispatcherFactory: () => ({ async destroy() {}, async close() {} }),
      fetchImpl: async () => {
        const item = plan[step++];
        return new Response(item.body ?? null, { status: item.status ?? 200, headers: item.headers });
      },
    };
  }
  const original = "http://public.test/start";
  const [browse] = createHttpTools(dependencies([
    { status: 302, headers: { location: "/final" } },
    { body: `<html><body>${"x".repeat(40_000)}</body></html>`, headers: { "content-type": "text/html" } },
  ]));
  const browsed = await browse.execute({ url: original });
  assert.equal(browsed.url, original);
  assert.equal(browsed.finalUrl, "http://public.test/final");
  assert.equal(browsed.redirectCount, 1);
  assert.equal(browsed.text.length, 32_768);
  assert.equal(browsed.truncated, true);

  const [, request] = createHttpTools(dependencies([
    { body: "y".repeat(40_000), headers: { "set-cookie": "secret=1", "x-safe": "yes" } },
  ]));
  const requested = await request.execute({ url: original });
  assert.equal(requested.url, original);
  assert.equal(requested.finalUrl, original);
  assert.equal(requested.redirectCount, 0);
  assert.equal(requested.body.length, 32_768);
  assert.equal(requested.truncated, true);
  assert.equal(requested.headers["x-safe"], "yes");
  assert.equal(requested.headers["set-cookie"], undefined);
});

test("adapter authorization applies static policy before transport", async () => {
  const [browse, request] = createHttpTools();
  assert.equal((await browse.authorize({ url: "http://127.0.0.1/" })).ok, false);
  assert.equal((await request.authorize({ url: "http://[::ffff:127.0.0.1]/" })).ok, false);
  assert.equal((await request.authorize({ url: "https://user:pass@public.test/" })).ok, false);
  assert.equal((await request.authorize({ url: "https://public.test/" })).ok, true);
});

test("hop-by-hop and spoofable connection headers are rejected", async () => {
  for (const name of ["Host", "Content-Length", "Connection", "Transfer-Encoding", "Upgrade"]) {
    await assert.rejects(mockGuard("http://one.test/", [], { request: { ...base, headers: { [name]: "invalid" } } }), (error) => error.category === "validation");
  }
});

test("real Undici transport pins a hostname to the validated loopback address", async (t) => {
  const old = { private: process.env.TOOL_HTTP_ALLOW_PRIVATE, node: process.env.NODE_ENV };
  process.env.TOOL_HTTP_ALLOW_PRIVATE = "1";
  process.env.NODE_ENV = "test";
  t.after(() => {
    if (old.private === undefined) delete process.env.TOOL_HTTP_ALLOW_PRIVATE; else process.env.TOOL_HTTP_ALLOW_PRIVATE = old.private;
    if (old.node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old.node;
  });
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push({ host: request.headers.host, url: request.url });
    if (request.url === "/start") {
      response.writeHead(302, { location: "/final" });
      response.end();
      return;
    }
    response.end("pinned-response");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address();
  let lookups = 0;
  const result = await withEgressGuard(`http://public.test:${port}/start`, base, responseText, {
    lookupAll: async () => {
      lookups += 1;
      return [{ address: "127.0.0.1", family: 4 }];
    },
  });
  assert.equal(result.text, "pinned-response");
  assert.equal(result.metadata.redirectCount, 1);
  assert.equal(lookups, 2);
  assert.deepEqual(requests, [
    { host: `public.test:${port}`, url: "/start" },
    { host: `public.test:${port}`, url: "/final" },
  ]);
});
