// Files and folders the page asks for through the File System Access API.

/**
 * The answer to Electron's `file-system-access-restricted`: a folder or file
 * Chromium keeps from pages — the Desktop itself, the home folder, Windows,
 * Program Files — was chosen in a picker.
 *
 * Electron asks the app, and an app that does not answer leaves the picker
 * waiting for ever: the system dialog stays on the screen after Save, and every
 * picker after it is refused with "File picker already active". So there is
 * always an answer. The app's own page is let in: the user chose the place in
 * the system's dialog, and the app writes only what it has shown and been told
 * to, as a program would. Anything else that found its way into a window is
 * refused.
 *
 * @web-only Chrome answers this itself, with a dialog of its own that sends the
 *   user back to the picker; the browser edition never meets it
 * @param {{ origin?: string }} details
 * @param {(address: string) => boolean} isApp
 * @returns {"allow" | "deny"}
 */
function restrictedPathAnswer(details, isApp) {
  return isApp(String(details?.origin ?? "")) ? "allow" : "deny";
}

module.exports = { restrictedPathAnswer };
