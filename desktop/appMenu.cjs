"use strict";

/**
 * The app's menu bar, the shell's own (the owner's decision, 2026-12-09): one set of menus for
 * every window and every tab, there from the window's first frame, never taken away and always one
 * height. No page hands over a menu; what a page says is how its items stand — which can be
 * chosen, which wear a tick, the words of the few that change (Undo Typing, Download) — and the
 * items a page says nothing of are greyed. The app's own commands (New Tab, New Window, Close
 * Window, Exit, the zoom, the tabs' two) are the shell's, run by the shell, and can always be
 * chosen, whatever the tab in front is or whether it has drawn yet.
 *
 * What the menus are made of — their titles, their items, the keys the chosen profile gives them —
 * comes from the app's own definition (`src/ui/shell/desktopMenu.ts`, `menuShape`), which the app's
 * pages hand the shell whenever it changes: the language and the shortcut profile live there. The
 * shell keeps the last one for the whole app and on disk, so a window opened before any page has
 * spoken — the first after a start — has it too.
 *
 * @web-only the browser's menu is the toolbar's ☰; a Mac's AppKit menu bar is the application's
 */

/** The app's commands the shell runs itself. */
const APP_COMMANDS = new Set([
  "newWindow",
  "newTab",
  "closeWindow",
  "quit",
  "zoomIn",
  "zoomOut",
  "zoomReset",
  "moveTab",
  "mergeAll",
  "toggleTabBar",
]);

const ROLES = new Set(["cut", "copy", "paste"]);
/** The stretch of File a tab that builds no menus may hand over by itself (`withProjectRows`). */
const PROJECTS = "projects";
const TYPES = new Set(["normal", "separator", "checkbox", "radio", "submenu"]);
const text = (value, most = 400) => typeof value === "string" && value.length <= most;

/** One item of a shape as given, checked field by field; nothing for an item that is not one. */
function shapeItem(one, depth) {
  if (one === null || typeof one !== "object" || !TYPES.has(one.type)) return undefined;
  if (one.type === "separator") return { type: "separator" };
  const item = { type: one.type };
  if (one.id !== undefined) {
    if (!text(one.id, 200)) return undefined;
    item.id = one.id;
  }
  if (one.label !== undefined) {
    if (!text(one.label)) return undefined;
    item.label = one.label;
  }
  if (one.accelerator !== undefined) {
    if (!text(one.accelerator, 60)) return undefined;
    item.accelerator = one.accelerator;
  }
  if (one.registerAccelerator === true) item.registerAccelerator = true;
  if (one.group === PROJECTS) item.group = PROJECTS;
  if (one.role !== undefined) {
    if (!ROLES.has(one.role)) return undefined;
    item.role = one.role;
  }
  if (one.app !== undefined) {
    if (!APP_COMMANDS.has(one.app)) return undefined;
    item.app = one.app;
  }
  if (one.type === "submenu") {
    if (depth > 2 || !Array.isArray(one.submenu)) return undefined;
    const submenu = one.submenu.map((inner) => shapeItem(inner, depth + 1));
    if (submenu.includes(undefined)) return undefined;
    item.submenu = submenu;
  }
  return item;
}

/** The menus a page gave as the app's, checked; nothing for anything else. */
function checkedShape(given) {
  if (!Array.isArray(given) || given.length === 0 || given.length > 20) return undefined;
  const menus = [];
  for (const menu of given) {
    if (menu === null || typeof menu !== "object" || !text(menu.label, 100)) return undefined;
    if (!Array.isArray(menu.items) || menu.items.length > 300) return undefined;
    const items = menu.items.map((one) => shapeItem(one, 0));
    if (items.includes(undefined)) return undefined;
    menus.push({ label: menu.label, items });
  }
  return menus;
}

/**
 * `shape` with the projects' rows as `given`, from a tab of the app's own: they take the place of
 * those there, which open and close with an item of the group. Nothing for rows that are none, or
 * a shape that has no such stretch.
 */
function withProjectRows(shape, given) {
  const rows = checkedShape([{ label: "", items: given }])?.[0].items;
  const ends = (items) => [
    items.findIndex((one) => one.group === PROJECTS),
    items.findLastIndex((one) => one.group === PROJECTS),
  ];
  if (rows === undefined || rows.length === 0) return undefined;
  const [first, last] = ends(rows);
  // The rows given are the whole stretch, so the next to be given finds its ends again.
  if (first !== 0 || last !== rows.length - 1) return undefined;
  const at = shape.findIndex((menu) => ends(menu.items)[0] >= 0);
  if (at < 0) return undefined;
  const { items } = shape[at];
  const [from, to] = ends(items);
  return shape.with(at, {
    ...shape[at],
    items: [...items.slice(0, from), ...rows, ...items.slice(to + 1)],
  });
}

/** A page's word on its items, checked: what can be chosen, what is ticked, what an item says. */
function checkedState(given) {
  const items = new Map();
  const options = { keys: true, appMenu: undefined };
  if (given === null || typeof given !== "object") return { items, options };
  if (given.items !== null && typeof given.items === "object") {
    for (const [id, one] of Object.entries(given.items)) {
      if (!text(id, 200) || one === null || typeof one !== "object") continue;
      const stands = {};
      if (typeof one.enabled === "boolean") stands.enabled = one.enabled;
      if (typeof one.checked === "boolean") stands.checked = one.checked;
      if (text(one.label)) stands.label = one.label;
      items.set(id, stands);
    }
  }
  if (given.keys === false) options.keys = false;
  if (given.appMenu !== null && typeof given.appMenu === "object") options.appMenu = given.appMenu;
  return { items, options };
}

/**
 * The menus before any page has said what they are — the very first start: the shell's own
 * commands under their usual titles, in English, until the app's own words arrive.
 */
function firstShape() {
  const item = (label, app, accelerator) => ({
    type: "normal",
    id: `app.${app}`,
    label,
    app,
    ...(accelerator === undefined ? {} : { accelerator, registerAccelerator: true }),
  });
  return [
    {
      label: "&File",
      items: [
        item("New Window", "newWindow"),
        item("New Tab", "newTab"),
        { type: "separator" },
        item("Close Window", "closeWindow"),
        { type: "separator" },
        item("Exit", "quit"),
      ],
    },
    { label: "&Edit", items: [] },
    {
      label: "&View",
      items: [
        item("Show Tab Bar", "toggleTabBar"),
        { type: "separator" },
        item("Zoom In", "zoomIn", "CmdOrCtrl+Plus"),
        item("Zoom Out", "zoomOut", "CmdOrCtrl+-"),
        item("Actual Size", "zoomReset", "CmdOrCtrl+0"),
      ],
    },
    {
      label: "&Window",
      items: [item("Move Tab to New Window", "moveTab"), item("Merge All Windows", "mergeAll")],
    },
    { label: "&Help", items: [] },
  ];
}

// Zoom In is Ctrl+Plus, and on most keyboards that is Ctrl+= as well, or the numeric pad's: the
// same command under the other spellings, not drawn.
const ALSO = {
  "CmdOrCtrl+Plus": ["CmdOrCtrl+=", "CmdOrCtrl+numadd"],
  "CmdOrCtrl+-": ["CmdOrCtrl+numsub"],
};

/**
 * The template of one page's menu bar: the app's `shape`, each item as the page's `state` has it.
 * An item of the app's is always there to choose and runs `run.app(name)` — unless the shell says
 * otherwise of it (`run.stands(name)`: View ▸ Show Tab Bar, its words and whether the window
 * allows it); any other runs
 * `run.page(id)` in the page, and is greyed unless the page said it can be chosen. A heading — an
 * item with no id — is a greyed title.
 *
 * While the window's tab has a dialog up (`run.held`), the dialog is modal to the whole window, its
 * menus too: every command is greyed, the app's own as well, and only Cut, Copy and Paste stand,
 * for the dialog's fields.
 */
function menuTemplate(shape, state, run) {
  const held = run.held === true;
  // While a shortcut is recorded (`keys: false`) the menu answers no key: none is drawn, and Cut,
  // Copy and Paste are plain items running the page's command, as a role keeps its key.
  const keys = state.options.keys !== false;
  const item = (one) => {
    if (one.type === "separator") return { type: "separator" };
    const shell = one.app === undefined ? undefined : run.stands?.(one.app);
    const stands = shell ?? (one.id === undefined ? undefined : state.items.get(one.id));
    const label = stands?.label ?? one.label ?? "";
    if (one.type === "submenu") {
      return { type: "submenu", label, submenu: items(one.submenu) };
    }
    const app = one.app !== undefined;
    const enabled =
      !(held && (one.role === undefined || !keys)) &&
      (app ? stands?.enabled !== false : one.id !== undefined && stands?.enabled === true);
    const keyed =
      one.accelerator === undefined || !keys
        ? {}
        : { accelerator: one.accelerator, registerAccelerator: one.registerAccelerator === true };
    // Cut, Copy and Paste are the system's: the role raises the focused element's event, which a
    // text field answers with its text and the dump with its bytes.
    if (one.role !== undefined && keys) return { role: one.role, label, enabled, ...keyed };
    return {
      type: one.type,
      label,
      enabled,
      ...(one.type === "checkbox" || one.type === "radio"
        ? { checked: stands?.checked === true }
        : {}),
      ...keyed,
      ...(app
        ? { click: run.app(one.app) }
        : one.id === undefined
          ? {}
          : { click: run.page(one.id) }),
    };
  };
  const items = (list) =>
    list.flatMap((one) => [
      item(one),
      ...(keys && one.registerAccelerator === true ? (ALSO[one.accelerator] ?? []) : []).map(
        (accelerator) => ({ ...item(one), accelerator, visible: false })
      ),
    ]);
  return shape.map((menu) => ({ label: menu.label, submenu: items(menu.items) }));
}

module.exports = { APP_COMMANDS, checkedShape, checkedState, firstShape, menuTemplate, withProjectRows };
