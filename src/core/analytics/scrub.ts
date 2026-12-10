/**
 * What is taken out of an event before it leaves, on top of the closed list (`analyticsEvent`).
 * The SDK adds properties of its own — the page's address and the one it came from — and an
 * exception carries its message and stack, which may name an open file or, from the single-file
 * build opened from disk, the folder it lies in.
 *
 * - The page's address is its origin alone, and only a web one: `file://` gives the reader's
 *   folders, and a path or query is the app's own state.
 * - Where the page came from is not kept: a referrer is someone else's address.
 * - In an exception, a `file://` path keeps its last part, and the name of every file open is
 *   replaced.
 *
 * @web-only the SDK's own properties, which upstream's sink does not send (no page, no address)
 */

/** Properties of the SDK's that say where the page is or came from. */
const ADDRESS_PROPERTIES = [
  "$pathname",
  "$referrer",
  "$referring_domain",
  "$initial_referrer",
  "$initial_referring_domain",
  "$initial_current_url",
  "$initial_pathname",
  "$initial_host",
  "title",
  "$title",
];

/**
 * Families of them: where the visit began (`$session_entry_url`, `…_pathname`, `…_referrer`) — a
 * page opened from disk began in the reader's folders.
 */
const ADDRESS_PREFIXES = ["$session_entry_", "$initial_"];

/** What stands for an open file's name in an exception. */
export const FILE_NAME_STANDIN = "<file>";

/** A name shorter than this is not looked for: it would match inside words. */
const SHORTEST_NAME = 3;

export interface ScrubContext {
  /** The page's origin when it is a web one (`https://…`); undefined for `file:` and the like. */
  readonly origin: string | undefined;
  /** The names of the files open now. */
  readonly names: readonly string[];
}

/** `properties` as they may be sent. */
export function scrubProperties(
  event: string,
  properties: Record<string, unknown>,
  context: ScrubContext
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...properties };
  for (const key of Object.keys(out)) {
    if (
      ADDRESS_PROPERTIES.includes(key) ||
      ADDRESS_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      delete out[key];
    }
  }
  if (context.origin === undefined) {
    delete out.$current_url;
    delete out.$host;
  } else if ("$current_url" in out) {
    out.$current_url = context.origin;
  }
  if (event !== "$exception") return out;
  const names = context.names;
  for (const [key, value] of Object.entries(out)) {
    if (key.startsWith("$exception") || key === "$sentry_exception") {
      out[key] = scrubValue(value, names);
    }
  }
  return out;
}

function scrubValue(value: unknown, names: readonly string[]): unknown {
  if (typeof value === "string") return scrubText(value, names);
  if (Array.isArray(value)) return value.map((one) => scrubValue(one, names));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, one]) => [key, scrubValue(one, names)])
    );
  }
  return value;
}

/** What stands where a path on the reader's disk was. */
export const PATH_STANDIN = "<path>";

/** Where a path on the reader's disk begins: a Windows drive or network path, or a POSIX home. */
const DISK_PATH_START = String.raw`(?:[A-Za-z]:[\\/]|\\\\[^\s\\]|\/(?:Users|home|root|Volumes|mnt|media|private|tmp|var\/folders)\/)`;
/** One quoted, as Node quotes the path an error is about: it runs to the quote, spaces and all. */
const QUOTED_DISK_PATH = new RegExp(String.raw`(['"\x60])${DISK_PATH_START}[^'"\x60\n]*\1`, "g");
/** One left bare: it can only be taken to end at a space. */
const BARE_DISK_PATH = new RegExp(String.raw`(?<![\w.])${DISK_PATH_START}[^\s)'"\x60]*`, "g");
/** The program's own scripts, opened from the disk: the last part says where in it it failed. */
const FILE_URL = /file:\/\/[^\s)"'`]*/g;

/**
 * `text` with the paths on the reader's disk and the known files' names taken out. A path is
 * taken out whole: its folders name the account and the work, and its last part may be the folder
 * of the account itself or the dump's own name. Only a `file://` URL — the program's own script,
 * in a page opened from the disk — keeps its last part.
 */
export function scrubText(text: string, names: readonly string[]): string {
  let out = text
    .replace(FILE_URL, (url) => `…/${url.slice(url.lastIndexOf("/") + 1)}`)
    .replace(QUOTED_DISK_PATH, (_path, quote: string) => `${quote}${PATH_STANDIN}${quote}`)
    .replace(BARE_DISK_PATH, PATH_STANDIN);
  for (const name of names) {
    if (name.length >= SHORTEST_NAME) out = out.split(name).join(FILE_NAME_STANDIN);
  }
  return out;
}
