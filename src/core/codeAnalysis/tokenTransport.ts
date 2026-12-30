/**
 * Whether a server's address may be sent a token. Over `https`, any. Over plain `http`, where
 * whoever carries the traffic reads it, only one that stays in the house: this machine, a private
 * address, Tailscale's, or a name without a dot (upstream's `Design/SERVER_ACCOUNTS.md` §3).
 *
 * Judged by the address as it is written, with no lookup. A spelling that another part of the
 * system may read as another address is refused.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TokenTransport.swift#TokenTransport
 * @upstream-differs the address as text, `src/core` having no `URL`: a host in other letters than
 * ASCII is refused over `http`, where upstream judges the ASCII form `URL` gives it
 */
export const TokenTransport = {
  /** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TokenTransport.swift#TokenTransport.allows */
  allows(address: string): boolean {
    const parts = addressParts(address);
    if (parts === undefined) return false;
    if (parts.scheme === "https") return true;
    const { host } = parts;
    if (parts.hasUser) return false;
    if (host.startsWith("[")) return host.endsWith("]") && isHomeV6(host.slice(1, -1));
    if (host.includes(".")) {
      const bytes = ipv4(host);
      return bytes !== undefined && isHomeV4(bytes);
    }
    return isShortName(host);
  },
};

/** An `http` or `https` address taken apart; undefined for anything else. */
interface AddressParts {
  readonly scheme: "http" | "https";
  readonly hasUser: boolean;
  /** Lower case; an IPv6 address in its brackets. */
  readonly host: string;
  readonly port: number;
}

/** @web-only upstream takes `URL` and `URLComponents` apart */
function addressParts(address: string): AddressParts | undefined {
  // A backslash ends the authority for the platform's `fetch`, as a slash does.
  const match = /^(https?):\/\/([^/?#\\]*)/iu.exec(address.trim());
  if (match === null) return undefined;
  const scheme = (match[1] ?? "").toLowerCase() === "https" ? "https" : "http";
  const whole = match[2] ?? "";
  const authority = whole.slice(whole.lastIndexOf("@") + 1);
  const split = /^(\[[^\]]*\]|[^:]*)(?::([0-9]{0,5}))?$/u.exec(authority);
  if (split === null) return undefined;
  const host = (split[1] ?? "").toLowerCase();
  const port = split[2] === undefined || split[2] === "" ? undefined : Number(split[2]);
  if (host === "" || (port !== undefined && port > 65535)) return undefined;
  return {
    scheme,
    hasUser: whole.includes("@"),
    host,
    port: port ?? (scheme === "https" ? 443 : 80),
  };
}

/**
 * `scheme://host:port`, the part of an address that says who is spoken to; undefined for what is
 * no web address.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/KeptServerToken.swift#KeptServerToken.address
 */
export function serverAddressOf(address: string): string | undefined {
  const parts = addressParts(address);
  return parts === undefined ? undefined : `${parts.scheme}://${parts.host}:${parts.port}`;
}

/**
 * Four decimal numbers and nothing else: `127.1` and `0177.0.0.1` are read one way here and
 * another there.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TokenTransport.swift#TokenTransport.ipv4
 */
function ipv4(text: string): number[] | undefined {
  const pieces = text.split(".");
  if (pieces.length !== 4) return undefined;
  const bytes = pieces.map((piece) =>
    /^(?:0|[1-9][0-9]{0,2})$/u.test(piece) ? Number(piece) : -1
  );
  return bytes.every((byte) => byte >= 0 && byte <= 255) ? bytes : undefined;
}

/** @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TokenTransport.swift#TokenTransport.isHome */
function isHomeV4(bytes: readonly number[]): boolean {
  const [first = 0, second = 0] = bytes;
  return (
    first === 127 ||
    first === 10 ||
    (first === 192 && second === 168) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 100 && second >= 64 && second <= 127)
  );
}

/**
 * `::1`, the private range `fc00::/7`, which holds Tailscale's `fd7a:115c:a1e0::/48`, and an IPv4
 * address written as `::ffff:…`.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TokenTransport.swift#TokenTransport.isHome
 */
function isHomeV6(text: string): boolean {
  const bytes = ipv6(text);
  if (bytes === undefined) return false;
  if (((bytes[0] ?? 0) & 0xfe) === 0xfc) return true;
  if (bytes.slice(0, 10).every((byte) => byte === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isHomeV4(bytes.slice(12));
  }
  return bytes.every((byte, index) => byte === (index === 15 ? 1 : 0));
}

/** The sixteen bytes of an IPv6 address. @web-only upstream asks the system's `inet_pton` */
function ipv6(text: string): number[] | undefined {
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const read = (half: string, last: boolean): number[] | undefined => {
    if (half === "") return [];
    const bytes: number[] = [];
    const groups = half.split(":");
    for (const [index, group] of groups.entries()) {
      if (last && index === groups.length - 1 && group.includes(".")) {
        const dotted = ipv4(group);
        if (dotted === undefined) return undefined;
        bytes.push(...dotted);
      } else {
        if (!/^[0-9a-f]{1,4}$/iu.test(group)) return undefined;
        const value = Number.parseInt(group, 16);
        bytes.push(value >> 8, value & 0xff);
      }
    }
    return bytes;
  };
  const head = read(halves[0] ?? "", halves.length === 1);
  const tail = halves.length === 1 ? [] : read(halves[1] ?? "", true);
  if (head === undefined || tail === undefined) return undefined;
  const missing = 16 - head.length - tail.length;
  // `::` stands for at least one group.
  if (halves.length === 1 ? missing !== 0 : missing < 2) return undefined;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

/**
 * A name, not a number: `2130706433` and `0x7f000001` are addresses.
 *
 * @upstream Packages/CodeAnalysis/Sources/CodeAnalysis/TokenTransport.swift#TokenTransport.isShortName
 */
function isShortName(host: string): boolean {
  return /^[a-z0-9_-]+$/u.test(host) && !/^0x[0-9a-f]*$/u.test(host) && /[a-z]/u.test(host);
}
