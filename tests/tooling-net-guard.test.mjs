import test from "node:test";
import assert from "node:assert/strict";
import {
  assertDestinationNameAllowed,
  assertResolvedAddressesAllowed,
  classifyAddress,
  isPrivateHttpOverrideAllowed,
  parseHttpUrl,
} from "@/lib/tooling/net-guard";

const cases = [
  // Public IPv4 controls and range boundaries.
  ["8.8.8.8", "public"], ["1.1.1.1", "public"], ["9.255.255.255", "public"],
  ["11.0.0.0", "public"], ["100.63.255.255", "public"], ["100.128.0.0", "public"],
  ["126.255.255.255", "public"], ["128.0.0.0", "public"],
  ["169.253.255.255", "public"], ["169.255.0.0", "public"],
  ["172.15.255.255", "public"], ["172.32.0.0", "public"],
  ["192.167.255.255", "public"], ["192.169.0.0", "public"],
  ["192.0.1.0", "public"], ["192.0.3.0", "public"],
  ["192.88.98.255", "public"], ["192.88.100.0", "public"],
  ["198.17.255.255", "public"], ["198.20.0.0", "public"],
  ["198.50.255.255", "public"], ["198.52.0.0", "public"],
  ["203.0.112.255", "public"], ["203.0.114.0", "public"], ["223.255.255.255", "public"],
  // Private/local IPv4.
  ["10.0.0.0", "private-or-local"], ["10.255.255.255", "private-or-local"],
  ["100.64.0.0", "private-or-local"], ["100.127.255.255", "private-or-local"],
  ["127.0.0.1", "private-or-local"], ["127.255.255.255", "private-or-local"],
  ["169.254.0.0", "private-or-local"], ["169.254.255.255", "private-or-local"],
  ["172.16.0.0", "private-or-local"], ["172.31.255.255", "private-or-local"],
  ["192.168.0.0", "private-or-local"], ["192.168.255.255", "private-or-local"],
  // Reserved IPv4.
  ["0.0.0.0", "reserved"], ["0.255.255.255", "reserved"],
  ["192.0.0.0", "reserved"], ["192.0.0.255", "reserved"],
  ["192.0.2.0", "reserved"], ["192.0.2.255", "reserved"],
  ["192.88.99.0", "reserved"], ["192.88.99.255", "reserved"],
  ["198.18.0.0", "reserved"], ["198.19.255.255", "reserved"],
  ["198.51.100.0", "reserved"], ["198.51.100.255", "reserved"],
  ["203.0.113.0", "reserved"], ["203.0.113.255", "reserved"],
  ["224.0.0.1", "reserved"], ["239.255.255.255", "reserved"],
  ["240.0.0.0", "reserved"], ["255.255.255.255", "reserved"],
  // Public IPv6 and private/special ranges.
  ["2001:200::1", "public"], ["2001:4860:4860::8888", "public"],
  ["2606:4700:4700::1111", "public"], ["3ffe::1", "public"], ["3fff:f000::1", "public"],
  ["::1", "private-or-local"], ["0:0:0:0:0:0:0:1", "private-or-local"],
  ["fc00::1", "private-or-local"], ["fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "private-or-local"],
  ["fe80::1", "private-or-local"], ["febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "private-or-local"],
  ["::", "reserved"], ["::8.8.8.8", "reserved"],
  ["64:ff9b::808:808", "reserved"], ["64:ff9b:1::808:808", "reserved"],
  ["100::1", "reserved"], ["2001::1", "reserved"], ["2001:1ff:ffff::1", "reserved"],
  ["2001:db8::1", "reserved"], ["2002::1", "reserved"], ["2002:ffff:ffff::1", "reserved"],
  ["3fff::1", "reserved"], ["3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff", "reserved"],
  ["ff02::1", "reserved"], ["ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "reserved"],
  ["4000::1", "reserved"],
  // Mapped IPv4 recursively inherits policy.
  ["::ffff:8.8.8.8", "public"], ["::ffff:808:808", "public"],
  ["::ffff:127.0.0.1", "private-or-local"], ["::ffff:7f00:1", "private-or-local"],
  ["::ffff:169.254.169.254", "private-or-local"], ["::ffff:a9fe:a9fe", "private-or-local"],
  ["::ffff:10.0.0.1", "private-or-local"], ["::ffff:192.0.2.1", "reserved"],
  // Invalid direct input.
  ["[::1]", "invalid"], ["[::ffff:127.0.0.1]", "invalid"],
  ["2130706433", "invalid"], ["0177.0.0.1", "invalid"], ["127.1", "invalid"],
  ["0x7f.1", "invalid"], ["fe80::1%eth0", "invalid"], ["not-an-ip", "invalid"],
  ["256.0.0.1", "invalid"], ["1.2.3", "invalid"], ["", "invalid"],
];

test("address classifier covers public/private/reserved/invalid tables", async (t) => {
  for (const [address, expected] of cases) {
    await t.test(`${address || "<empty>"} => ${expected}`, () => {
      assert.equal(classifyAddress(address), expected);
    });
  }
});

test("WHATWG URL normalisation precedes classification for non-standard IPv4", () => {
  for (const raw of ["2130706433", "0177.0.0.1", "127.1", "0x7f.1"]) {
    const parsed = parseHttpUrl(`http://${raw}/`);
    assert.equal(parsed.hostname, "127.0.0.1");
    assert.equal(classifyAddress(parsed.hostname), "private-or-local");
  }
  const mapped = parseHttpUrl("http://[::ffff:127.0.0.1]/");
  assert.equal(mapped.hostname, "::ffff:7f00:1");
  assert.equal(classifyAddress(mapped.hostname), "private-or-local");
});

test("URL parser enforces HTTP(S), no credentials, and normalised hostnames", () => {
  const parsed = parseHttpUrl("https://Example.COM.:443/path");
  assert.equal(parsed.hostname, "example.com");
  assert.equal(parsed.url.hostname, "example.com");
  assert.equal(parsed.url.protocol, "https:");
  for (const raw of ["file:///tmp/a", "ftp://example.com", "https://user:pass@example.com", "not a url", "http://"]) {
    assert.throws(() => parseHttpUrl(raw), (error) => error.category === "validation", raw);
  }
});

test("static destination policy handles local names and IP literals", () => {
  for (const hostname of ["localhost", "localhost.", "service.local", "service.internal", "127.0.0.1"]) {
    const parsed = parseHttpUrl(`http://${hostname}/`);
    assert.throws(() => assertDestinationNameAllowed(parsed, { allowPrivate: false }), (error) => error.category === "denied");
    assert.doesNotThrow(() => assertDestinationNameAllowed(parsed, { allowPrivate: true }));
  }
  assert.doesNotThrow(() => assertDestinationNameAllowed(parseHttpUrl("https://example.com"), { allowPrivate: false }));
  assert.throws(
    () => assertDestinationNameAllowed(parseHttpUrl("http://224.0.0.1"), { allowPrivate: true }),
    (error) => error.category === "denied",
  );
});

test("resolved-address assertion fails closed for mixed, empty, reserved, and family-mismatched answers", () => {
  assert.throws(
    () => assertResolvedAddressesAllowed([{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }], { allowPrivate: false }),
    (error) => error.category === "denied",
  );
  assert.throws(() => assertResolvedAddressesAllowed([], { allowPrivate: false }), (error) => error.category === "denied");
  assert.throws(
    () => assertResolvedAddressesAllowed([{ address: "8.8.8.8", family: 6 }], { allowPrivate: false }),
    (error) => error.category === "denied",
  );
  assert.throws(
    () => assertResolvedAddressesAllowed([{ address: "224.0.0.1", family: 4 }], { allowPrivate: true }),
    (error) => error.category === "denied",
  );
  assert.doesNotThrow(() => assertResolvedAddressesAllowed([{ address: "8.8.8.8", family: 4 }], { allowPrivate: false }));
  assert.doesNotThrow(() => assertResolvedAddressesAllowed([{ address: "127.0.0.1", family: 4 }], { allowPrivate: true }));
});

test("private override is exact and always inert in production", () => {
  assert.equal(isPrivateHttpOverrideAllowed({ TOOL_HTTP_ALLOW_PRIVATE: "1", NODE_ENV: "development" }), true);
  assert.equal(isPrivateHttpOverrideAllowed({ TOOL_HTTP_ALLOW_PRIVATE: "1" }), true);
  for (const NODE_ENV of ["production", "test", "development"]) {
    const expected = NODE_ENV !== "production";
    assert.equal(isPrivateHttpOverrideAllowed({ TOOL_HTTP_ALLOW_PRIVATE: "1", NODE_ENV }), expected);
  }
  for (const value of [undefined, "", "0", "true", "01"]) {
    assert.equal(isPrivateHttpOverrideAllowed({ TOOL_HTTP_ALLOW_PRIVATE: value, NODE_ENV: "development" }), false);
  }
});
