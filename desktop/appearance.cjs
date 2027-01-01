// The app's theme as the shell holds it (Design/DESKTOP_TABS.md, "One theme for the whole window"):
// the choice kept between runs, so the first window is made in it, and the ground under what has
// not been drawn yet.
const fs = require("node:fs");

const SCHEMES = ["light", "dark", "system"];

/**
 * The colours a page hands the strip (`publishTabColors`) in either theme, as theme.css and app.css
 * have them. The shell's own, for a theme no page has said yet: one changed while every window was
 * covered or minimized is heard by no page until its window is seen, and would be seen in the old.
 */
const LIGHT = {
  strip: "#e0e0e3",
  tab: "#ffffff",
  tabHover: "#ffffff",
  surface: "#ffffff",
  border: "#d6d6da",
  text: "#1b1b1f",
  muted: "#6a6a73",
  menu: "#f6f6f7",
  menuBorder: "#b4b4bb",
  selection: "rgb(43 108 176 / 0.24)",
  faint: "#97979f",
};
const DARK = {
  strip: "#0d0d10",
  tab: "#323235",
  tabHover: "#323235",
  surface: "#1b1b1f",
  border: "#37373e",
  text: "#ececee",
  muted: "#9a9aa2",
  menu: "#26262b",
  menuBorder: "#4e4e57",
  selection: "rgb(106 169 233 / 0.28)",
  faint: "#6a6a73",
};

function palette(dark) {
  return dark ? DARK : LIGHT;
}

/** The page's surface in either theme: what an undrawn view shows. */
function ground(dark) {
  return palette(dark).surface;
}

/**
 * The theme the app is set to, kept in `file()`. The setting itself is the pages', in their own
 * storage, which the main process cannot read before one has loaded; this is its last word.
 */
function schemeStore(file) {
  let kept;
  const read = () => {
    if (kept === undefined) {
      try {
        const { scheme } = JSON.parse(fs.readFileSync(file(), "utf8"));
        kept = SCHEMES.includes(scheme) ? scheme : "system";
      } catch {
        kept = "system";
      }
    }
    return kept;
  };
  return {
    read,
    keep(scheme) {
      if (!SCHEMES.includes(scheme) || scheme === read()) return;
      kept = scheme;
      try {
        fs.writeFileSync(file(), JSON.stringify({ scheme }));
      } catch {
        // Not kept, the next start is in the system's theme until its page says.
      }
    },
  };
}

module.exports = { SCHEMES, ground, palette, schemeStore };
