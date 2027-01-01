// The theme kept between runs, so the first window is made in it (appearance.cjs).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { ground, palette, schemeStore } = require("../appearance.cjs");

test("the theme chosen in one run is the next one's from the start; nothing kept is the system's", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "appearance-"));
  const file = path.join(folder, "appearance.json");
  try {
    const first = schemeStore(() => file);
    assert.equal(first.read(), "system");
    first.keep("dark");
    assert.equal(first.read(), "dark");
    assert.equal(schemeStore(() => file).read(), "dark");
    // Not a theme: what was kept stands.
    first.keep("sepia");
    assert.equal(schemeStore(() => file).read(), "dark");
    first.keep("system");
    assert.equal(schemeStore(() => file).read(), "system");
    fs.writeFileSync(file, '{"scheme":"sepia"}');
    assert.equal(schemeStore(() => file).read(), "system");
  } finally {
    fs.rmSync(folder, { recursive: true });
  }
});

test("the shell's own colours are the pages' in either theme", () => {
  const css = fs.readFileSync(path.join(__dirname, "../../src/ui/theme/theme.css"), "utf8");
  const names = {
    strip: "shell-band",
    surface: "surface",
    border: "border",
    text: "text",
    muted: "text-muted",
    menu: "surface-raised",
    menuBorder: "border-strong",
    selection: "selection",
    faint: "text-faint",
  };
  for (const [name, variable] of Object.entries(names)) {
    // The light theme's first, then the dark one's twice: the system's and the one chosen.
    const [light, ...dark] = [
      ...css.matchAll(new RegExp(`^\\s*--${variable}:\\s*([^;]+);`, "gm")),
    ].map((found) => found[1]);
    assert.equal(palette(false)[name], light, name);
    assert.deepEqual(dark, [palette(true)[name], palette(true)[name]], name);
  }
  // `--shell-tab-raised`: nine parts of the surface to one of white.
  for (const dark of [false, true]) {
    const raised = ground(dark).replace(/[0-9a-f]{2}/g, (part) =>
      Math.round(Number.parseInt(part, 16) * 0.9 + 25.5).toString(16)
    );
    assert.equal(palette(dark).tabHover, raised);
    assert.equal(palette(dark).tab, raised);
  }
});
