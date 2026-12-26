/**
 * What a Find bar searches, and so which of its parts it has. The bar and its query controls ask
 * the profile what they offer — never which profile it is — so everything a profile means is
 * written down here, once.
 *
 * - `hexDump`: the bytes of a dump — an encoding to read the pattern in, Smart Search, hex
 *   patterns and the pattern library, and the pane's results list.
 * - `code`: the code panel's text, the C of the function on screen — the pattern is text,
 *   matched under the case and whole-word rules.
 *
 * @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile
 */
export type FindBarProfile = "hexDump" | "code";

/** @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.choosesEncoding */
export const choosesEncoding = (profile: FindBarProfile): boolean => profile === "hexDump";

/** @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.offersSmartSearch */
export const offersSmartSearch = (profile: FindBarProfile): boolean => profile === "hexDump";

/** @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.offersPatternLibrary */
export const offersPatternLibrary = (profile: FindBarProfile): boolean => profile === "hexDump";

/**
 * The button that lists every occurrence in the pane's results panel. The code's list of every
 * occurrence is the navigator's Search tab instead.
 *
 * @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.offersResultsList
 */
export const offersResultsList = (profile: FindBarProfile): boolean => profile === "hexDump";

/** @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.offersWholeWord */
export const offersWholeWord = (profile: FindBarProfile): boolean => profile === "code";

/**
 * Which list of recent queries the field offers and writes to: one for dumps, one for code. A
 * byte pattern is noise in C, and a name is noise in a dump.
 *
 * @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.history
 * @upstream ByteRipperApp/Search/FindBarProfile.swift#FindBarProfile.History
 */
export const historyOf = (profile: FindBarProfile): "bytes" | "code" =>
  profile === "hexDump" ? "bytes" : "code";
