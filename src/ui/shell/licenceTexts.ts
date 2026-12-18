/**
 * The app's own licence and the notices of the work it contains, as the repository's root keeps
 * them. They are a chunk of their own, fetched when a reader opens one: every copy of the app —
 * the hosted page, a page kept on disk, the desktop build — carries them, and no visit pays for
 * them.
 *
 * @web-only upstream's build copies the two files into the app's folder; a page has none, so they are a chunk of its own
 */
import licence from "../../../LICENSE?raw";
import notices from "../../../THIRD_PARTY_NOTICES.md?raw";

export { licence, notices };
