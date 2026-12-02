import "server-only";
import { isIP } from "node:net";
import { ToolExecutionError } from "./errors";

export type AddressClass = "public" | "private-or-local" | "reserved" | "invalid";
export interface ResolvedAddress { address: string; family: 4 | 6 }
export interface ParsedHttpDestination { url: URL; hostname: string }

const V4_PRIVATE = [
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const;
const V4_RESERVED = [
  ["0.0.0.0", 8],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const;

function invalidUrl(): ToolExecutionError {
  return new ToolExecutionError(
    "validation",
    "Invalid argument: url must be a valid HTTP/HTTPS URL without credentials.",
  );
}

function deniedDestination(): ToolExecutionError {
  return new ToolExecutionError("denied", "HTTP destination is blocked by egress policy.");
}

export function parseHttpUrl(rawUrl: string): ParsedHttpDestination {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw invalidUrl();
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw invalidUrl();
  }
  const parsedHostname = url.hostname.toLowerCase();
  if (!parsedHostname) throw invalidUrl();
  const bracketedIpv6 = parsedHostname.startsWith("[") && parsedHostname.endsWith("]");
  const hostname = bracketedIpv6
    ? parsedHostname.slice(1, -1)
    : parsedHostname.replace(/\.$/, "");
  if (!hostname) throw invalidUrl();
  // Use the same normalised DNS hostname for URL Host and TLS SNI. IPv6 brackets
  // are URL syntax and are therefore retained by the URL serializer.
  if (!bracketedIpv6 && url.hostname !== hostname) url.hostname = hostname;
  return { url, hostname };
}

function ipv4ToNumber(address: string): number | null {
  if (isIP(address) !== 4) return null;
  const parts = address.split(".").map(Number);
  return (((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3]) >>> 0;
}

function inV4Range(value: number, base: string, prefix: number): boolean {
  const network = ipv4ToNumber(base);
  if (network === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) === (network & mask);
}

function ipv6Groups(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  const halves = address.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const text = side.split(":");
    const groups: number[] = [];
    for (const [index, part] of text.entries()) {
      if (part.includes(".")) {
        if (index !== text.length - 1) return null;
        const ipv4 = ipv4ToNumber(part);
        if (ipv4 === null) return null;
        groups.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
      } else {
        if (!/^[\da-f]{1,4}$/i.test(part)) return null;
        groups.push(Number.parseInt(part, 16));
      }
    }
    return groups;
  };

  const head = parseSide(halves[0]);
  const tail = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!head || !tail) return null;
  const count = head.length + tail.length;
  if (halves.length === 1 ? count !== 8 : count >= 8) return null;
  return [...head, ...Array.from({ length: 8 - count }, () => 0), ...tail];
}

function ipv6ToBigInt(address: string): bigint | null {
  const groups = ipv6Groups(address);
  if (!groups) return null;
  return groups.reduce((value, group) => (value << BigInt(16)) | BigInt(group), BigInt(0));
}

function v6Base(address: string): bigint {
  const value = ipv6ToBigInt(address);
  if (value === null) throw new Error(`Invalid internal IPv6 base: ${address}`);
  return value;
}

function inV6Range(value: bigint, base: string, prefix: number): boolean {
  const shift = BigInt(128 - prefix);
  return (value >> shift) === (v6Base(base) >> shift);
}

function classifyIpv4(value: number): AddressClass {
  if (V4_PRIVATE.some(([base, prefix]) => inV4Range(value, base, prefix))) return "private-or-local";
  if (V4_RESERVED.some(([base, prefix]) => inV4Range(value, base, prefix))) return "reserved";
  return "public";
}

export function classifyAddress(address: string): AddressClass {
  const ipv4 = ipv4ToNumber(address);
  if (ipv4 !== null) return classifyIpv4(ipv4);
  const ipv6 = ipv6ToBigInt(address);
  if (ipv6 === null) return "invalid";

  // Mapped IPv4 must inherit the embedded address's policy before any broad
  // IPv6 range is considered.
  if (inV6Range(ipv6, "::ffff:0:0", 96)) {
    return classifyIpv4(Number(ipv6 & BigInt("0xffffffff")) >>> 0);
  }
  if (ipv6 === BigInt(1)) return "private-or-local";
  if (inV6Range(ipv6, "fc00::", 7) || inV6Range(ipv6, "fe80::", 10)) {
    return "private-or-local";
  }
  if (
    inV6Range(ipv6, "::", 96) ||
    inV6Range(ipv6, "64:ff9b::", 96) ||
    inV6Range(ipv6, "64:ff9b:1::", 48) ||
    inV6Range(ipv6, "100::", 64) ||
    inV6Range(ipv6, "2001::", 23) ||
    inV6Range(ipv6, "2001:db8::", 32) ||
    inV6Range(ipv6, "2002::", 16) ||
    inV6Range(ipv6, "3fff::", 20) ||
    inV6Range(ipv6, "ff00::", 8)
  ) {
    return "reserved";
  }
  return inV6Range(ipv6, "2000::", 3) ? "public" : "reserved";
}

export function assertDestinationNameAllowed(
  destination: ParsedHttpDestination,
  options: { allowPrivate: boolean },
): void {
  const hostname = destination.hostname;
  const privateName = hostname === "localhost" || hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") || hostname.endsWith(".internal");
  if (privateName) {
    if (!options.allowPrivate) throw deniedDestination();
    return;
  }
  if (isIP(hostname) !== 0) {
    const classification = classifyAddress(hostname);
    if (classification === "public" || (classification === "private-or-local" && options.allowPrivate)) return;
    throw deniedDestination();
  }
}

export function assertResolvedAddressesAllowed(
  addresses: readonly ResolvedAddress[],
  options: { allowPrivate: boolean },
): void {
  if (addresses.length === 0) throw deniedDestination();
  for (const candidate of addresses) {
    const family = isIP(candidate.address);
    const classification = classifyAddress(candidate.address);
    if (
      family === 0 ||
      family !== candidate.family ||
      classification === "invalid" ||
      classification === "reserved" ||
      (classification === "private-or-local" && !options.allowPrivate)
    ) {
      throw deniedDestination();
    }
  }
}

export function isPrivateHttpOverrideAllowed(env: {
  TOOL_HTTP_ALLOW_PRIVATE?: string;
  NODE_ENV?: string;
}): boolean {
  return env.TOOL_HTTP_ALLOW_PRIVATE === "1" && env.NODE_ENV !== "production";
}
