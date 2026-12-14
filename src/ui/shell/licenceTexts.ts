/**
 * The app's own licence and the notices of the work it contains, as the repository's root keeps
 * them. They are a chunk of their own, fetched when a reader opens one: every copy of the app —
 * the hosted page, a page kept on disk, the desktop build — carries them, and no visit pays for
 * them.
 *
 * @web-only the texts must accompany the built program, and a page has no folder to put them in
 */
import licence from "../../../LICENSE?raw";
import notices from "../../../THIRD_PARTY_NOTICES.md?raw";

export { licence, notices };
