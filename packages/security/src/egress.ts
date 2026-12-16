import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent } from "undici";

/**
 * Outbound network guard for MCP connections (blueprint §47). Every request Zion makes to a
 * customer-supplied URL goes through `createGuardedFetch`, which:
 *  - accepts https only (http solely for explicitly allow-listed development hosts);
 *  - rejects credentials in URLs, IP literals and hostnames in private or reserved ranges;
 *  - re-checks every address DNS returns at connect time, so DNS rebinding cannot reach
 *    private networks after the URL was validated;
 *  - never follows redirects;
 *  - bounds response size.
 */
export class EgressError extends Error {
  override name = "EgressError";
  readonly code = "EGRESS_BLOCKED";
}

export interface EgressPolicy {
  /**
   * `host:port` pairs that may use http and resolve to private addresses. Development only
   * (for example the synthetic MCP server on localhost); empty in production.
   */
  allowedPrivateHosts: readonly string[];
  /** Upper bound for a single response body. */
  maxResponseBytes: number;
}

export const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

// prettier-ignore
const BLOCKED_V4 = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const;
// IPv4-compatible (::/96), IPv4-mapped (::ffff:0:0/96) and NAT64 (64:ff9b::/96) are blocked
// outright: each can smuggle a private IPv4 address inside an IPv6 literal.
// prettier-ignore
const BLOCKED_V6 = [
  ["::", 96], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48],
  ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10],
  ["fec0::", 10], ["ff00::", 8],
] as const;

const blockList = new BlockList();
for (const [net, prefix] of BLOCKED_V4) blockList.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of BLOCKED_V6) blockList.addSubnet(net, prefix, "ipv6");

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".lan"];

/** True for loopback, private, link-local, carrier-grade NAT, multicast and reserved addresses. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return blockList.check(address, family === 4 ? "ipv4" : "ipv6");
}

const defaultPort = (url: URL) => url.port || (url.protocol === "https:" ? "443" : "80");
const hostKey = (url: URL) => `${url.hostname.replace(/^\[|\]$/g, "")}:${defaultPort(url)}`;

export function isAllowListed(url: URL, policy: EgressPolicy): boolean {
  return policy.allowedPrivateHosts.includes(hostKey(url));
}

/** Validates a destination before any connection is attempted. Returns the parsed URL. */
export function assertSafeUrl(raw: string, policy: EgressPolicy): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new EgressError("The endpoint is not a valid URL.");
  }
  if (url.username || url.password) {
    throw new EgressError("Endpoint URLs must not contain credentials.");
  }
  const allowListed = isAllowListed(url, policy);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && allowListed)) {
    throw new EgressError("Only https:// endpoints are allowed.");
  }
  if (allowListed) return url;

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) {
    if (isBlockedAddress(host)) {
      throw new EgressError("This destination is not allowed (private or reserved address).");
    }
  } else if (
    host === "localhost" ||
    !host.includes(".") ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  ) {
    throw new EgressError("This destination is not allowed (internal host name).");
  }
  return url;
}

/** DNS lookup that refuses to hand undici a blocked address (defeats DNS rebinding). */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    const list = Array.isArray(addresses) ? addresses : [];
    const blocked = list.find((entry) => isBlockedAddress(entry.address));
    if (list.length === 0 || blocked) {
      return callback(
        new EgressError("This destination resolves to a private or reserved address."),
        "",
        0,
      );
    }
    if (options.all) return (callback as (e: null, a: typeof list) => void)(null, list);
    const [first] = list;
    return callback(null, first!.address, first!.family);
  });
};

const strictAgent = new Agent({ connect: { lookup: guardedLookup }, connections: 64 });
const devAgent = new Agent({ connections: 16 });

function limitBody(response: Response, maxBytes: number): Response {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxBytes) {
    void response.body?.cancel();
    throw new EgressError("The response is larger than allowed.");
  }
  if (!response.body) return response;
  let total = 0;
  const limited = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes)
          controller.error(new EgressError("The response is larger than allowed."));
        else controller.enqueue(chunk);
      },
    }),
  );
  return new Response(limited, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export type GuardedFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** A fetch for untrusted destinations. Plug into the MCP client transport's `fetch` option. */
export function createGuardedFetch(policy: EgressPolicy): GuardedFetch {
  return async (input, init) => {
    const url = assertSafeUrl(input instanceof URL ? input.href : input, policy);
    const dispatcher = isAllowListed(url, policy) ? devAgent : strictAgent;
    // `dispatcher` is honoured by Node's built-in fetch (undici); it is not in the DOM typings.
    const response = await fetch(url, {
      ...init,
      redirect: "manual",
      dispatcher,
    } as unknown as RequestInit);
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel();
      throw new EgressError("The server answered with a redirect; redirects are not followed.");
    }
    return limitBody(response, policy.maxResponseBytes);
  };
}

/** Reads `MCP_ALLOWED_PRIVATE_HOSTS`; refuses allow-list entries in production. */
export function egressPolicyFromEnv(env: {
  NODE_ENV?: string;
  MCP_ALLOWED_PRIVATE_HOSTS?: string[];
  MCP_MAX_RESPONSE_BYTES?: number;
}): EgressPolicy {
  const allowed = env.MCP_ALLOWED_PRIVATE_HOSTS ?? [];
  if (env.NODE_ENV === "production" && allowed.length > 0) {
    throw new EgressError("MCP_ALLOWED_PRIVATE_HOSTS must be empty in production.");
  }
  return {
    allowedPrivateHosts: allowed.map((h) => h.toLowerCase()),
    maxResponseBytes: env.MCP_MAX_RESPONSE_BYTES ?? DEFAULT_MAX_RESPONSE_BYTES,
  };
}
