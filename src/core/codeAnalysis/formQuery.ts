import { encodeUtf8 } from "@/core/text/utf";

/**
 * A query string the owner and the server read back exactly.
 *
 * Both decode a query as a form does, `+` as a space, while a plain URL builder leaves a `+` in a
 * value as it is: `section: "SMM + DXE"` would arrive as "SMM   DXE". Every query the app's remote
 * builds goes through here.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/FormQuery.swift#FormQuery
 */
export const FormQuery = {
  /**
   * `name=value&…`, the names sorted, each name and value percent-encoded past the unreserved
   * characters — `+` as `%2B`. A name without a value is the name alone. Empty for no pairs.
   *
   * @upstream Packages/GhidraHost/Sources/GhidraHost/FormQuery.swift#FormQuery.encode
   */
  encode(pairs: Readonly<Record<string, string | null | undefined>>): string {
    return Object.keys(pairs)
      .sort(byUnicodeScalars)
      .map((name) => {
        const value = pairs[name];
        if (value === undefined || value === null) return escaped(name);
        return `${escaped(name)}=${escaped(value)}`;
      })
      .join("&");
  },
};

/**
 * Swift's `String` order, which `sorted()` uses: by Unicode scalars, where JavaScript's default
 * compares UTF-16 code units — the two differ only past U+FFFF.
 */
function byUnicodeScalars(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    const x = a[at]?.codePointAt(0) ?? 0;
    const y = b[at]?.codePointAt(0) ?? 0;
    if (x !== y) return x - y;
  }
  return a.length - b.length;
}

/**
 * Only the unreserved characters stay as they are: `+`, `&`, `=` and the rest are percent-encoded,
 * byte by byte of their UTF-8.
 *
 * @upstream Packages/GhidraHost/Sources/GhidraHost/FormQuery.swift#FormQuery.unreserved
 * @upstream Packages/GhidraHost/Sources/GhidraHost/FormQuery.swift#FormQuery.escaped
 */
function escaped(text: string): string {
  let out = "";
  for (const byte of encodeUtf8(text)) {
    const character = String.fromCharCode(byte);
    out += UNRESERVED.test(character)
      ? character
      : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

const UNRESERVED = /^[A-Za-z0-9\-._~/:]$/u;
