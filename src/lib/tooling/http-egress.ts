import "server-only";
import { lookup } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch, type Dispatcher, type Response as UndiciResponse } from "undici";
import { ToolExecutionError } from "./errors";
import {
  assertDestinationNameAllowed,
  assertResolvedAddressesAllowed,
  isPrivateHttpOverrideAllowed,
  parseHttpUrl,
  type ParsedHttpDestination,
  type ResolvedAddress,
} from "./net-guard";

const MAX_REDIRECTS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const FORBIDDEN_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "keep-alive",
  "upgrade",
  "te",
  "trailer",
  "proxy-authorization",
]);
const REDIRECT_CREDENTIAL_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "cookie2"]);

export interface HttpEgressRequest {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
}

export interface HttpEgressDependencies {
  lookupAll?: (hostname: string) => Promise<readonly ResolvedAddress[]>;
  fetchImpl?: typeof import("undici").fetch;
  dispatcherFactory?: (
    hostname: string,
    pinnedAddresses: readonly ResolvedAddress[],
  ) => Dispatcher;
}

export interface HttpResponseMetadata {
  finalUrl: URL;
  redirectCount: number;
}

function timeoutError(): ToolExecutionError {
  return new ToolExecutionError("timeout", "The tool exceeded its execution time limit.");
}

function deniedResolution(): ToolExecutionError {
  return new ToolExecutionError("denied", "HTTP destination could not be resolved safely.");
}

function internalTransport(): ToolExecutionError {
  return new ToolExecutionError("internal", "The tool could not complete safely.");
}

function safeTransportError(error: unknown, aborted: boolean): ToolExecutionError {
  if (error instanceof ToolExecutionError) return error;
  if (aborted || (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))) {
    return timeoutError();
  }
  return internalTransport();
}

function defaultLookupAll(hostname: string): Promise<readonly ResolvedAddress[]> {
  return new Promise((resolve, reject) => {
    lookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(addresses.map((entry) => ({
        address: entry.address,
        family: entry.family === 4 ? 4 : 6,
      })));
    });
  });
}

export function createPinnedLookup(addresses: readonly ResolvedAddress[]): LookupFunction {
  const pinned = Object.freeze(addresses.map((entry) => Object.freeze({ ...entry })));
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, pinned.map((entry) => ({ address: entry.address, family: entry.family })));
      return;
    }
    callback(null, pinned[0].address, pinned[0].family);
  };
}

export function tlsServername(hostname: string): string | undefined {
  return isIP(hostname) === 0 ? hostname : undefined;
}

function defaultDispatcherFactory(
  hostname: string,
  pinnedAddresses: readonly ResolvedAddress[],
): Dispatcher {
  return new Agent({
    connect: {
      lookup: createPinnedLookup(pinnedAddresses),
      servername: tlsServername(hostname),
    },
  });
}

function validateHeaders(headers: Record<string, string>): void {
  if (Object.keys(headers).some((name) => FORBIDDEN_HEADERS.has(name.toLowerCase()))) {
    throw new ToolExecutionError("validation", "Invalid argument: request headers are not allowed by HTTP policy.");
  }
}

function withoutHeaders(headers: Record<string, string>, denied: ReadonlySet<string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !denied.has(name.toLowerCase())));
}

function redirectMethod(
  status: number,
  method: HttpEgressRequest["method"],
  headers: Record<string, string>,
  body: string | undefined,
): { method: HttpEgressRequest["method"]; headers: Record<string, string>; body?: string } {
  const becomesGet = (status === 303 && method !== "HEAD") || ((status === 301 || status === 302) && method === "POST");
  if (!becomesGet) return { method, headers, body };
  return {
    method: "GET",
    headers: Object.fromEntries(Object.entries(headers).filter(([name]) => !name.toLowerCase().startsWith("content-"))),
    body: undefined,
  };
}

async function cancelResponse(response: UndiciResponse): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The per-hop dispatcher is destroyed below regardless of cancellation errors.
  }
}

async function destroyDispatcher(dispatcher: Dispatcher): Promise<void> {
  try {
    await dispatcher.destroy();
  } catch {
    // Cleanup errors never expose transport internals or mask the safe tool result.
  }
}

async function closeDispatcher(dispatcher: Dispatcher): Promise<void> {
  try {
    await dispatcher.close();
  } catch {
    await destroyDispatcher(dispatcher);
  }
}

interface Deadline {
  signal: AbortSignal;
  aborted: () => boolean;
  race<T>(promise: Promise<T> | T): Promise<T>;
  stop(): void;
}

function createDeadline(timeoutMs: number): Deadline {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout>;
  const expiration = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(timeoutError());
    }, timeoutMs);
  });
  // Promise.race installs its own handlers, but this also prevents an unhandled
  // rejection if a synchronous validation error wins before the first race.
  void expiration.catch(() => undefined);
  return {
    signal: controller.signal,
    aborted: () => timedOut,
    race<T>(promise: Promise<T> | T): Promise<T> {
      return Promise.race([Promise.resolve(promise), expiration]);
    },
    stop() {
      clearTimeout(timer);
    },
  };
}

export async function withEgressGuard<T>(
  rawUrl: string,
  request: HttpEgressRequest,
  consume: (response: UndiciResponse, metadata: HttpResponseMetadata) => Promise<T>,
  dependencies: HttpEgressDependencies = {},
): Promise<T> {
  const lookupAll = dependencies.lookupAll ?? defaultLookupAll;
  const fetchImpl = dependencies.fetchImpl ?? undiciFetch;
  const dispatcherFactory = dependencies.dispatcherFactory ?? defaultDispatcherFactory;
  validateHeaders(request.headers);
  let current: ParsedHttpDestination = parseHttpUrl(rawUrl);
  const deadline = createDeadline(request.timeoutMs);
  const allowPrivate = isPrivateHttpOverrideAllowed(process.env);
  let method = request.method;
  let headers = { ...request.headers };
  let body = request.body;
  let redirectCount = 0;
  let active: Dispatcher | null = null;

  try {
    while (true) {
      assertDestinationNameAllowed(current, { allowPrivate });
      let addresses: readonly ResolvedAddress[];
      try {
        addresses = await deadline.race(lookupAll(current.hostname));
      } catch (error) {
        if (error instanceof ToolExecutionError && error.category === "timeout") throw error;
        throw deniedResolution();
      }
      assertResolvedAddressesAllowed(addresses, { allowPrivate });

      try {
        active = dispatcherFactory(current.hostname, addresses);
      } catch (error) {
        throw safeTransportError(error, deadline.aborted());
      }

      let response: UndiciResponse;
      try {
        response = await deadline.race(fetchImpl(current.url, {
          method,
          headers,
          body: method === "GET" || method === "HEAD" ? undefined : body,
          redirect: "manual",
          dispatcher: active,
          signal: deadline.signal,
        }));
      } catch (error) {
        await deadline.race(destroyDispatcher(active));
        active = null;
        throw safeTransportError(error, deadline.aborted());
      }

      const location = response.headers.get("location");
      if (REDIRECT_STATUSES.has(response.status) && location) {
        try {
          if (redirectCount >= MAX_REDIRECTS) {
            throw new ToolExecutionError("denied", "HTTP redirect policy blocked the request.");
          }
          let next: ParsedHttpDestination;
          try {
            next = parseHttpUrl(new URL(location, current.url).toString());
          } catch (error) {
            if (error instanceof ToolExecutionError) throw error;
            throw new ToolExecutionError("validation", "Invalid argument: redirect location is not a valid HTTP/HTTPS URL.");
          }
          if (current.url.protocol === "https:" && next.url.protocol === "http:") {
            throw new ToolExecutionError("denied", "HTTP redirect policy blocked the request.");
          }
          let nextHeaders = headers;
          if (current.url.origin !== next.url.origin) {
            nextHeaders = withoutHeaders(nextHeaders, REDIRECT_CREDENTIAL_HEADERS);
          }
          const transitioned = redirectMethod(response.status, method, nextHeaders, body);
          await deadline.race(cancelResponse(response));
          await deadline.race(destroyDispatcher(active));
          active = null;
          current = next;
          method = transitioned.method;
          headers = transitioned.headers;
          body = transitioned.body;
          redirectCount += 1;
        } catch (error) {
          await deadline.race(cancelResponse(response));
          if (active) await deadline.race(destroyDispatcher(active));
          active = null;
          throw safeTransportError(error, deadline.aborted());
        }
        continue;
      }

      try {
        return await deadline.race(consume(response, { finalUrl: current.url, redirectCount }));
      } catch (error) {
        await deadline.race(destroyDispatcher(active));
        active = null;
        throw safeTransportError(error, deadline.aborted());
      } finally {
        if (active) await deadline.race(closeDispatcher(active));
        active = null;
      }
    }
  } finally {
    try {
      if (active) await deadline.race(destroyDispatcher(active));
    } finally {
      deadline.stop();
    }
  }
}
