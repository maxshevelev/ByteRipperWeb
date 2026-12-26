"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  checkedShape,
  checkedState,
  firstShape,
  menuTemplate,
  withProjectRows,
} = require("../appMenu.cjs");

const shape = checkedShape([
  {
    label: "File",
    items: [
      {
        type: "normal",
        id: "app.newTab",
        label: "New Tab",
        app: "newTab",
        accelerator: "CmdOrCtrl+T",
        registerAccelerator: true,
      },
      { type: "normal", id: "menu.file.open", label: "Open…", accelerator: "CmdOrCtrl+O" },
      { type: "separator" },
      { type: "normal", label: "Recent" },
    ],
  },
  {
    label: "Edit",
    items: [
      { type: "normal", id: "menu.edit.undo", label: "Undo" },
      {
        type: "normal",
        id: "menu.edit.copy",
        label: "Copy",
        role: "copy",
        accelerator: "CmdOrCtrl+C",
      },
      { type: "checkbox", id: "menu.view.minimap", label: "Minimap" },
    ],
  },
]);

const run = {
  app: (name) => `app:${name}`,
  page: (id) => `page:${id}`,
};

test("a page that has said nothing has the menus, the app's commands chosen and its own greyed", () => {
  const template = menuTemplate(shape, checkedState(undefined), run);
  assert.deepEqual(
    template.map((menu) => menu.label),
    ["File", "Edit"]
  );
  const [newTab, open, , heading] = template[0].submenu;
  assert.equal(newTab.enabled, true);
  assert.equal(newTab.click, "app:newTab");
  assert.equal(open.enabled, false);
  assert.equal(open.click, "page:menu.file.open");
  assert.equal(heading.enabled, false);
  assert.equal(heading.click, undefined);
});

test("a page's word on its items: chosen, ticked, in its own words", () => {
  const state = checkedState({
    items: {
      "menu.file.open": { enabled: true },
      "menu.edit.undo": { enabled: true, label: "Undo Typing" },
      "menu.view.minimap": { enabled: true, checked: true },
      "app.newTab": { enabled: false },
    },
    keys: true,
  });
  const template = menuTemplate(shape, state, run);
  assert.equal(template[0].submenu[1].enabled, true);
  assert.equal(template[0].submenu[0].enabled, false);
  const [undo, copy, minimap] = template[1].submenu;
  assert.equal(undo.label, "Undo Typing");
  assert.equal(copy.role, "copy");
  assert.equal(minimap.checked, true);
});

test("while a shortcut is recorded the menus answer no key, the roles included", () => {
  const state = checkedState({ items: { "menu.edit.copy": { enabled: true } }, keys: false });
  const template = menuTemplate(shape, state, run);
  const flat = template.flatMap((menu) => menu.submenu);
  for (const item of flat) assert.equal(item.accelerator, undefined, item.label);
  const copy = template[1].submenu[1];
  assert.equal(copy.role, undefined);
  assert.equal(copy.click, "page:menu.edit.copy");
});

test("while a dialog is up every command is greyed, the app's own too, and only the roles stand", () => {
  const said = {
    items: { "menu.file.open": { enabled: true }, "menu.edit.copy": { enabled: true } },
    keys: true,
  };
  const template = menuTemplate(shape, checkedState(said), { ...run, held: true });
  const [newTab, open] = template[0].submenu;
  assert.equal(newTab.enabled, false);
  assert.equal(open.enabled, false);
  const [undo, copy, minimap] = template[1].submenu;
  assert.equal(undo.enabled, false);
  assert.equal(copy.role, "copy");
  assert.equal(copy.enabled, true);
  assert.equal(minimap.enabled, false);
  // Recording a shortcut is a dialog's too: Copy is the page's command then, and greyed.
  const recording = menuTemplate(shape, checkedState({ ...said, keys: false }), {
    ...run,
    held: true,
  });
  assert.equal(recording[1].submenu[1].enabled, false);
});

test("a shape that is not one is refused, an item at a time", () => {
  assert.equal(checkedShape([]), undefined);
  assert.equal(
    checkedShape([{ label: "File", items: [{ type: "normal", app: "reload" }] }]),
    undefined
  );
  assert.equal(
    checkedShape([{ label: "File", items: [{ type: "normal", role: "toggleDevTools" }] }]),
    undefined
  );
  assert.equal(checkedShape("File"), undefined);
});

test("before any page has spoken, the first menus carry the shell's own commands", () => {
  const first = checkedShape(firstShape());
  assert.ok(first !== undefined);
  const template = menuTemplate(first, checkedState(undefined), run);
  const items = template.flatMap((menu) => menu.submenu).filter((one) => one.click !== undefined);
  assert.ok(items.length > 0);
  for (const item of items) {
    assert.equal(item.enabled, true, item.label);
    assert.match(item.click, /^app:/);
  }
});

// A tab of the app's own builds no menus: its projects' rows take the place of those there.
test("the projects' rows from an app tab take the place of those in File, and nothing else", () => {
  const row = (label, group) => ({
    type: "normal",
    id: `m:File:${label}`,
    label,
    ...(group ? { group } : {}),
  });
  const before = checkedShape([
    { label: "Edit", items: [row("Undo")] },
    {
      label: "File",
      items: [row("New"), row("Open Project…", "projects"), row("Close Project", "projects"), row("Save")],
    },
  ]);
  const given = [
    row("Open Project…", "projects"),
    row("Bench"),
    { type: "separator" },
    row("Close Project", "projects"),
  ];
  const labels = (shape) => shape[1].items.map((one) => one.label ?? one.type);
  const after = withProjectRows(before, given);
  assert.deepEqual(labels(after), [
    "New",
    "Open Project…",
    "Bench",
    "separator",
    "Close Project",
    "Save",
  ]);
  assert.deepEqual(after[0], before[0]);
  // The next to be given finds its place again.
  assert.deepEqual(withProjectRows(after, [given[0], given[3]]), before);
  // Nothing that is not the whole stretch, that is no menu's rows, or that has nowhere to go.
  assert.equal(withProjectRows(before, [row("Bench")]), undefined);
  assert.equal(withProjectRows(before, given.slice(1)), undefined);
  assert.equal(withProjectRows(before, given.slice(0, 2)), undefined);
  assert.equal(withProjectRows(before, []), undefined);
  assert.equal(withProjectRows(before, "rows"), undefined);
  assert.equal(withProjectRows(firstShape(), given), undefined);
});
