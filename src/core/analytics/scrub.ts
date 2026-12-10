/**
 * What is taken out of an event before it leaves, on top of the closed list (`analyticsEvent`).
 * The SDK adds properties of its own — the page's address and the one it came from — and an
 * exception carries its message and stack, which may name an open file or, from the single-file
 * build opened from disk, the folder it lies in.
 *
 * - The page's address is its origin alone, and only a web one: `file://` gives the reader's
 *   folders, and a path or query is the app's own state.
 * - Where the page came from is not kept: a referrer is someone else's address.
 * - In an exception, every path and everything quoted is replaced, and the name of every file
 *   this page knows; a stack frame's script on the disk keeps its last part.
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

/**
 * @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.redactingPaths(in:)
 * @upstream-differs a stack frame's script keeps its last part, as upstream's binary image does
 */
function scrubValue(value: unknown, names: readonly string[]): unknown {
  if (typeof value === "string") return scrubText(value, names);
  if (Array.isArray(value)) return value.map((one) => scrubValue(one, names));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, one]) => [
        key,
        FILE_KEYS.includes(key) && typeof one === "string" ? fileOf(one) : scrubValue(one, names),
      ])
    );
  }
  return value;
}

/** A script's address: a web one as it is, one on the disk by its last part. */
function fileOf(address: string): string {
  return /^https?:/.test(address) ? address : lastPart(address);
}

/** What stands where a path on the reader's disk was. */
export const PATH_STANDIN = "<path>";

/** What stands where quoted text was. */
export const QUOTED_STANDIN = "“…”";

/** One path segment's character: no slash, no space, no colon, no quote. */
const SEGMENT = String.raw`[^/\s:'"\x60“”‘’]`;
/** The same on Windows, where a backslash divides the segments too. */
const WINDOWS_SEGMENT = String.raw`[^/\\\s:'"\x60“”‘’]`;

/**
 * A path: `/a/b/c`, `~/a`, `file:///a/b` — one that starts a word, so `assets/index.js:600`, a
 * script the browser names in a stack, stays. A folder may have spaces in its name (`USB DISK`,
 * `Mobile Documents`) since a slash follows it; the last segment may not, or the sentence after a
 * path would go with it.
 *
 * @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.segment
 * @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.pathPattern
 */
const POSIX_PATH = new RegExp(
  String.raw`(?<![\w.~/])(?:file://)?~?(?:/${SEGMENT}+(?:\s${SEGMENT}+)*(?=/))*/${SEGMENT}+/?`,
  "g"
);

/**
 * A Windows path, as the desktop shell's errors quote one: a drive (`C:\…`, `C:/…`) or a network
 * share (`\\server\…`), by the same rule.
 *
 * @web-only upstream runs on macOS alone
 */
const WINDOWS_PATH = new RegExp(
  String.raw`(?<![\w.~/\\])(?:[A-Za-z]:|\\\\${WINDOWS_SEGMENT}+)(?:[\\/]${WINDOWS_SEGMENT}+(?:\s${WINDOWS_SEGMENT}+)*(?=[\\/]))*[\\/]${WINDOWS_SEGMENT}*`,
  "g"
);

/** “bios.bin”, ‘bios.bin’, "bios.bin", 'bios.bin': what is quoted — not an apostrophe. */
const QUOTED = /“[^”]*”|‘[^’]*’|"[^"]*"|(?<!\w)'[^']*'(?!\w)/g;

/**
 * `text` with no path and no quoted name in it: an error's message may name a dump or the reader's
 * home folder. A name with no quotes and no path cannot be told from any other word and stays —
 * unless it is one of the files this page knows, which goes too.
 *
 * @upstream Packages/Analytics/Sources/AnalyticsPostHog/PostHogSink.swift#PostHogSink.redactingPaths(_:)
 * @upstream-differs Windows paths, and the known files' names, besides
 */
export function scrubText(text: string, names: readonly string[]): string {
  let out = text
    .replace(WINDOWS_PATH, PATH_STANDIN)
    .replace(POSIX_PATH, PATH_STANDIN)
    .replace(QUOTED, QUOTED_STANDIN);
  for (const name of names) {
    if (name.length >= SHORTEST_NAME) out = out.split(name).join(FILE_NAME_STANDIN);
  }
  return out;
}

/** A frame's or a module's file, which keeps only its last part: the program's own script. */
const FILE_KEYS = ["filename", "abs_path", "code_file"];

/** `path`'s last part. */
function lastPart(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
}
