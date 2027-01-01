import { type KeyShortcut, MOD, shortcut } from "@/core/keyBindings/keyShortcut";
import { L } from "@/core/localization/localization";
import { commandForShortcut, shortcutFor } from "@/state/keyboardShortcuts";
import { languageStore } from "@/state/settingsStore";
import { recordUsage, runningRowFrom } from "@/state/usageStatistics";
import { isMenuAction, type MenuEntry } from "@/ui/shell/menuModel";
import type { ToolbarState } from "@/ui/shell/toolbarState";

/**
 * The command menu as a native menu bar, when the page runs in the optional
 * Windows shell (`desktop/`, D15).
 *
 * The shell's preload script puts a bridge on the window; a browser has none,
 * and then nothing here does anything. What crosses the bridge is data only —
 * labels, states, ids — so the commands themselves stay in the page: a click
 * on the native item comes back as its id, and the page runs the same
 * `onSelect` its own menu would have.
 *
 * @web-only the desktop shell's menu bar; the browser keeps its own, and the
 * app's commands are in the toolbar's menu
 */

/** One item of a native menu, as Electron's template takes it. */
export interface NativeMenuItem {
  readonly type: "normal" | "separator" | "checkbox" | "radio" | "submenu";
  readonly id?: string;
  readonly label?: string;
  readonly enabled?: boolean;
  readonly checked?: boolean;
  /** Shown beside the label; the page, not the shell, answers the keys. */
  readonly accelerator?: string;
  /** The shell answers the accelerator itself, rather than only drawing it. */
  readonly registerAccelerator?: boolean;
  /** Electron's own editing command, which the item runs in place of a page command. */
  readonly role?: "cut" | "copy" | "paste";
  /** A menu of its own — File ▸ Open Recent — whose rows are items of their own. */
  readonly submenu?: readonly NativeMenuItem[];
  /** One of the app's commands, which the shell runs itself and never greys (`appMenu.cjs`). */
  readonly app?: AppMenuCommand;
  /** What the item says in the app's menus; `label` is what it says in this page now. */
  readonly restingLabel?: string;
}

/** The app's commands the shell's menu runs itself, whatever the tab in front. */
export type AppMenuCommand =
  | "newWindow"
  | "newTab"
  | "closeWindow"
  | "quit"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "moveTab"
  | "mergeAll"
  | "toggleTabBar";

/** A page's word on the app's menu items: which it can run, which are ticked, what they say. */
export interface NativeMenuState {
  readonly items: Readonly<
    Record<
      string,
      { readonly enabled: boolean; readonly checked?: boolean; readonly label?: string }
    >
  >;
  readonly keys: boolean;
  readonly appMenu?: KeylessAppMenu;
}

export interface NativeMenu {
  readonly label: string;
  readonly items: readonly NativeMenuItem[];
}

/** A text field's right-click menu, in the page's language: the shell has none of its own. */
export interface FieldMenuLabels {
  readonly cut: string;
  readonly copy: string;
  readonly paste: string;
  readonly selectAll: string;
}

/** What the shell's preload script exposes. */
export interface DesktopBridge {
  /**
   * The app's menus, as the shell's menu bar shows them in every window and every tab
   * (`desktop/appMenu.cjs`): what they are made of, not how they stand in this page.
   */
  setMenuShape(menus: readonly NativeMenu[]): void;
  /**
   * How the app's menu items stand in this page. `keys: false` takes the keys off every item —
   * a Mac's application menu, its Hide and Quit too — while a shortcut is being recorded.
   */
  setMenuState(state: NativeMenuState): void;
  /** The words of a text field's right-click menu, which the shell builds and shows. */
  setFieldMenu(labels: FieldMenuLabels): void;
  /**
   * The theme's colours the tab strip is drawn in, so the selected tab and the toolbar under it
   * are one surface (Design/DESKTOP_TABS.md). Absent from a shell built before tabs.
   */
  setTabColors?(colors: TabStripColors): void;
  /**
   * Where a panel raised in this page stands — its left, right and top in the page's pixels — or
   * `null` once none is: the shell's strip of tabs carries the panel's shadow on over its tabs.
   * Absent from a shell built before.
   */
  setPanelShadow?(edges: { left: number; right: number; top: number } | null): void;
  /**
   * What the tab's toolbar shows, as data: the shell draws the window's one toolbar from the
   * selected tab's (Design/DESKTOP_TABS.md, T8), and runs a control's command back in the page.
   * Absent from a shell built before.
   */
  setToolbarState?(state: ToolbarState): void;
  /** The words of the strip of tabs and of a tab's menu, in the page's language. */
  setTabWords?(words: {
    readonly lang: string;
    readonly newTab: string;
    readonly closeTab: string;
    readonly moveTab: string;
    readonly mergeAll: string;
    readonly showTabBar: string;
    readonly hideTabBar: string;
    readonly restore: string;
    readonly minimize: string;
    readonly maximize: string;
    readonly close: string;
  }): void;
  /**
   * The shell runs from the source tree (`npm start`), not from an installed build: it sends
   * no usage statistics and is offered no update. Absent from a shell built before, which is taken as an installed one.
   */
  readonly development?: boolean;
  /** Whether a thing done once a launch is still to be done; asking marks it done. */
  firstOfLaunch?(key: string): boolean;
  /** The window's page zoom, one step in or out, or back to 100 % for 0. */
  zoom(step: -1 | 0 | 1): void;
  /**
   * File ▸ Exit: closes every window front to back, as each one's ✕ would — each asks about its
   * own unsaved work — and the app goes with the last.
   */
  quit(): void;
  /**
   * File ▸ New Window: another window, cascaded off this one (Design/DESKTOP_WINDOWS.md) — handed
   * `handover` to take up as it comes up, when it is torn off with a pane or files (D5).
   */
  newWindow(handover?: unknown): void;
  /** File ▸ Close Window: this window, every tab in it, as its ✕ closes it. */
  closeWindow(): void;
  /**
   * File ▸ New Tab: an empty tab beside this one, in this window (Design/DESKTOP_TABS.md). Absent
   * from a shell built before tabs.
   */
  newTab?(): void;
  /**
   * Close on a tab with nothing left in it: this tab, as its ✕ on the strip closes it — the
   * window with its last tab, the app with its last window.
   */
  closeTab?(): void;
  /**
   * This tab, made of files — dropped on a New Tab zone, or handed by the system — was left with
   * nothing in it: it is not left behind (`MainViewController.openInNewTab`). Absent from a shell
   * built before it. `shownElsewhere`: a file of them was shown where it is open instead, so the tab
   * showing it is the one to come forward.
   */
  newTabLeftEmpty?(shownElsewhere: boolean): void;
  /**
   * A dialog of the page's is up, or the last one went: the shell holds the window's tab strip and
   * its tab keys meanwhile, so the dialog is modal to the window. Missing before tabs.
   */
  setModal?(up: boolean): void;
  /** Window ▸ Move Tab to New Window: this tab in a window of its own. Missing before tabs. */
  moveTabToNewWindow?(): void;
  /** Window ▸ Merge All Windows: every window's tabs into this one's. Missing before tabs. */
  mergeAllWindows?(): void;
  /**
   * View ▸ Show Tab Bar and Hide Tab Bar: this window's strip of tabs shown or hidden, which only
   * a window of one tab may. Missing before the strip could be hidden.
   */
  toggleTabBar?(): void;
  /**
   * Whether this build can replace itself: an installed one can, a portable
   * `.exe` or an unpacked `.zip` has nothing to install over.
   */
  readonly canInstallUpdate: boolean;
  /**
   * Downloads the release's setup, checks it against the release's own
   * `SHA256SUMS`, and runs it once the window has closed. Never answers when it
   * has worked — the app is gone by then.
   */
  installUpdate(version: string): Promise<UpdateInstallResult>;
  /**
   * The newest release's tag and page, asked by the shell — which follows the
   * release page's own redirect and so meets no API limit and no CORS rule —
   * or nothing when the repository has published none; `failed` when the shell
   * could not ask.
   */
  latestRelease(): Promise<
    { readonly tag: string; readonly page: string } | { readonly failed: true } | undefined
  >;
  /** Stops a download that is running; `installUpdate` then answers "cancelled". */
  cancelUpdate(): void;
  /** Hears how far `installUpdate` has got. Returns the way to stop listening. */
  onUpdateProgress(callback: (progress: UpdateProgress) => void): () => void;
}

/** How far an installation has got, as the shell reports it. */
export interface UpdateProgress {
  /**
   * `preparing` asks GitHub which files the release has, `download` fetches the
   * setup, `verify` checks it against the release's checksums, and `install`
   * is the window closing so that the installer can run.
   */
  readonly phase: "preparing" | "download" | "verify" | "install";
  readonly received?: number;
  readonly total?: number;
}

/** Why an installation did not happen. */
export type UpdateInstallResult =
  | { readonly status: "cancelled" }
  | { readonly status: "failed"; readonly reason: "unavailable" | "download" | "checksum" };

/**
 * Where the shell delivers a click: a function on the page's own window, which
 * the shell calls with `executeJavaScript(…, userGesture)`. A message over IPC
 * would arrive with no user activation, and Chromium refuses a file picker —
 * Open…, Save As… — to anything that is not handling a gesture; a command
 * called as a gesture is let through, as a click on the page's own menu is.
 */
const COMMAND_ENTRY = "__byteripperMenuCommand";
/** Where the shell reports a command of its own it ran, for the usage statistics. */
const APP_COMMAND_ENTRY = "__byteripperAppCommand";

/** The shell's bridge, or nothing in a browser. */
export function desktopBridge(): DesktopBridge | undefined {
  return (globalThis as { byteripperDesktop?: DesktopBridge }).byteripperDesktop;
}

const KEYS: Readonly<Record<string, string>> = {
  "⌘": "CmdOrCtrl",
  "⇧": "Shift",
  "⌥": "Alt",
  "⌃": "Ctrl",
  "←": "Left",
  "→": "Right",
  "↑": "Up",
  "↓": "Down",
};

/**
 * The menu's shortcut in Electron's accelerator form — `⇧⌘Z` is
 * `CmdOrCtrl+Shift+Z`, which the shell draws as Ctrl+Shift+Z on Windows — or
 * nothing for one it cannot spell.
 */
export function acceleratorOf(shortcut: string | undefined): string | undefined {
  if (shortcut === undefined || shortcut.length === 0) return undefined;
  const characters = [...shortcut];
  const parts: string[] = [];
  // The modifiers lead; what follows them is the key — one letter or digit,
  // an arrow, or a function key (⌃F4).
  while (characters.length > 1) {
    const named = KEYS[characters[0] ?? ""];
    if (named === undefined || ["Left", "Right", "Up", "Down"].includes(named)) break;
    parts.push(named);
    characters.shift();
  }
  const rest = characters.join("");
  const arrow = KEYS[rest];
  const key =
    arrow !== undefined && !parts.includes(arrow)
      ? arrow
      : /^[A-Za-z0-9]$/.test(rest)
        ? rest.toUpperCase()
        : rest === "+"
          ? "Plus"
          : rest === "-"
            ? "-"
            : /^F([1-9]|1[0-9]|2[0-4])$/.test(rest)
              ? rest
              : undefined;
  if (key === undefined || ["CmdOrCtrl", "Ctrl", "Alt", "Shift"].includes(key)) return undefined;
  // Modifiers in Electron's order.
  const modifiers = ["CmdOrCtrl", "Ctrl", "Alt", "Shift"].filter((one) => parts.includes(one));
  return [...modifiers, key].join("+");
}

/** The system's own keys for the editing roles, as accelerators and as the profile writes them. */
const SYSTEM_EDIT_KEYS = { cut: "CmdOrCtrl+X", copy: "CmdOrCtrl+C", paste: "CmdOrCtrl+V" } as const;
const SYSTEM_EDIT_CHORDS = { cut: "primary+x", copy: "primary+c", paste: "primary+v" } as const;

/**
 * How Cut, Copy or Paste stands in the native Edit menu: Electron's role, on the system's key while
 * the profile gives that key to this command or to none — the role raises the event a field and
 * the dump answer, and a Mac's Electron has no ⌘X, ⌘C or ⌘V in a field without it. When the profile
 * gives the system's key to another command (HxD's ⌘V, Paste Insert), the role takes the command's
 * own key instead (HxD's ⌘B for Paste), so no two items show one key and the menu never answers
 * the other command's key with this one; the page answers the system's key itself
 * (`shortcutDispatcher`). With no key of its own then, the row is a plain item: a role on no key
 * would wear the system's by default.
 *
 * @web-only AppKit's menu takes any key for these items; Electron's roles keep theirs
 */
function roleOf(
  role: keyof typeof SYSTEM_EDIT_KEYS,
  command: string | undefined
): { readonly role?: typeof role; readonly accelerator: string | undefined } | undefined {
  const owner = commandForShortcut(shortcut(SYSTEM_EDIT_CHORDS[role]));
  if (owner === undefined || owner === command)
    return { role, accelerator: SYSTEM_EDIT_KEYS[role] };
  const own = command === undefined ? undefined : acceleratorFor(shortcutFor(command));
  return own === undefined ? undefined : { role, accelerator: own };
}

/**
 * A profile's shortcut in Electron's accelerator form: `shift+primary+s` is `CmdOrCtrl+Shift+S`,
 * `shift+F3` is `Shift+F3`, `forward-delete` is `Delete` — or nothing for one Electron cannot
 * spell.
 *
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.put
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.menuKeyEquivalent
 * @upstream ByteRipperApp/Settings/KeyboardShortcuts.swift#KeyboardShortcuts.eventModifiers
 * @upstream-differs Electron's accelerator string, where AppKit takes a key equivalent and a mask
 */
export function acceleratorFor(keyed: KeyShortcut | undefined): string | undefined {
  if (keyed === undefined) return undefined;
  const modifiers: string[] = [];
  if ((keyed.modifiers & MOD.primary) !== 0) modifiers.push("CmdOrCtrl");
  if ((keyed.modifiers & MOD.control) !== 0) modifiers.push("Ctrl");
  if ((keyed.modifiers & MOD.option) !== 0) modifiers.push("Alt");
  if ((keyed.modifiers & MOD.shift) !== 0) modifiers.push("Shift");
  let key: string;
  switch (keyed.key.kind) {
    case "character":
      key = keyed.key.character === "+" ? "Plus" : keyed.key.character.toUpperCase();
      break;
    case "function":
      key = `F${keyed.key.number}`;
      break;
    case "forwardDelete":
      key = "Delete";
      break;
    case "insert":
      key = "Insert";
      break;
    case "left":
      key = "Left";
      break;
    case "right":
      key = "Right";
      break;
    case "up":
      key = "Up";
      break;
    case "down":
      key = "Down";
      break;
  }
  return [...modifiers, key].join("+");
}

/** Windows reads `&` as the next letter's mnemonic; a label means it literally. */
const plain = (label: string) => label.replaceAll("&", "&&");

/** How many characters of its menu's words and its own an uncommanded row's id carries. */
const MENU_ID_WORDS = 80;

/**
 * The flat command list as menus: every heading that opens a menu starts one,
 * and what comes before the first closes the first. A heading inside a menu is a
 * greyed title over its group, as the page's own menu draws it. Returns the
 * menus and the command each id stands for.
 */
export function nativeMenus(entries: readonly MenuEntry[]): {
  readonly menus: NativeMenu[];
  readonly commands: Map<string, () => void>;
} {
  const menus: { label: string; items: NativeMenuItem[] }[] = [];
  const commands = new Map<string, () => void>();
  const leading: NativeMenuItem[] = [];
  let current: { label: string; items: NativeMenuItem[] } | undefined;
  for (const entry of entries) {
    if (entry.kind === "heading" && entry.opensMenu === true) {
      current = { label: plain(entry.label), items: [] };
      menus.push(current);
      continue;
    }
    const into = current?.items ?? leading;
    if (entry.kind === "separator") {
      if (into.length > 0 && into[into.length - 1]?.type !== "separator") {
        into.push({ type: "separator" });
      }
      continue;
    }
    if (entry.kind === "heading") {
      into.push({ type: "normal", label: plain(entry.label), enabled: false });
      continue;
    }
    if (!isMenuAction(entry)) continue;
    // An id the item keeps whatever the page and whenever it is built, which is how the shell's
    // menu knows it in every tab: the command's, the app command's, or its words in its menu's —
    // not its place, which a row added above it in one tab and not another would give to a
    // different item, run in a tab that means another by it. Words cut short: the shell takes no
    // id longer than 200 (`appMenu.cjs`), and a recent project's name may be.
    const words = (text: string) => plain(text).slice(0, MENU_ID_WORDS);
    const base =
      entry.app !== undefined
        ? `app.${entry.app}`
        : (entry.command ??
          `${current === undefined ? "lead" : `m:${current.label.slice(0, MENU_ID_WORDS)}`}:${words(entry.restingLabel ?? entry.label)}`);
    let id = base;
    for (let again = 2; commands.has(id); again++) id = `${base}#${again}`;
    commands.set(id, entry.onSelect);
    // A command's key is the chosen profile's; a row that is no command of the profile's — the
    // shell's zoom — spells its own. Cut, Copy and Paste are Electron's roles, which is what gives
    // a field those keys at all in a Mac's Electron.
    const role = entry.role === undefined ? undefined : roleOf(entry.role, entry.command);
    const accelerator =
      role !== undefined
        ? role.accelerator
        : entry.command === undefined
          ? acceleratorOf(entry.shortcut)
          : acceleratorFor(shortcutFor(entry.command));
    into.push({
      type: entry.checked === undefined ? "normal" : entry.exclusive ? "radio" : "checkbox",
      id,
      label: plain(entry.label),
      enabled: entry.disabled !== true,
      ...(entry.checked === undefined ? {} : { checked: entry.checked }),
      ...(accelerator === undefined ? {} : { accelerator }),
      ...(entry.shellKey === true ? { registerAccelerator: true } : {}),
      ...(role === undefined ? {} : { role: role.role }),
      ...(entry.app === undefined ? {} : { app: entry.app }),
      ...(entry.restingLabel === undefined ? {} : { restingLabel: plain(entry.restingLabel) }),
    });
  }
  // What came before the first menu — Settings… — closes it, set apart, where
  // a Windows application keeps its settings: at the foot of File.
  while (leading[leading.length - 1]?.type === "separator") leading.pop();
  const first = menus[0];
  if (first !== undefined && leading.length > 0) {
    while (first.items[first.items.length - 1]?.type === "separator") first.items.pop();
    first.items.push({ type: "separator" }, ...leading);
  }
  // A separator that closes a menu separates nothing.
  for (const menu of menus) {
    while (menu.items[menu.items.length - 1]?.type === "separator") menu.items.pop();
  }
  return { menus, commands };
}

/** File ▸ Open Recent, as the shell's File menu carries it. */
export interface NativeOpenRecent {
  /** The recent files, most recent first; each opens itself — greyed where `enabled` is false. */
  readonly rows: readonly {
    readonly name: string;
    readonly open: () => void;
    readonly enabled?: boolean | undefined;
  }[];
  /** **Clear Menu**: forgets them all. */
  readonly clear: () => void;
}

let commands = new Map<string, () => void>();
let sent = "";

/**
 * The File menu's Open Recent submenu, inserted after its Open… row.
 *
 * Upstream fills the submenu by an `NSMenuDelegate` on every display; here the
 * rows are built once, and the shell re-sends the menu whenever the list
 * changes, so what is sent is what the next display shows.
 *
 * @upstream ByteRipperApp/App/OpenRecentMenuController.swift#OpenRecentMenuController.populate
 * @upstream-differs built at publish time rather than by a delegate on display
 * @upstream-differs **Clear Menu** is set apart from the files by a separator,
 * and an empty list shows a greyed "Empty" where upstream shows the OS's own
 * placeholder — Electron's is not localized
 */
function injectOpenRecent(
  menus: readonly { readonly label: string; readonly items: readonly NativeMenuItem[] }[],
  commandMap: Map<string, () => void>,
  openRecent: NativeOpenRecent,
  asState = false
): void {
  // A page that says apart what it runs has one menu of its own ids, which takes the rows too.
  const file = asState
    ? menus[0]
    : menus.find((menu) => menu.label === plain(L("File", { context: "menu" })));
  if (file === undefined) return;
  const rows: NativeMenuItem[] = openRecent.rows.map((row, index) => {
    const id = `recent.${index}`;
    commandMap.set(id, row.open);
    return {
      type: "normal",
      id,
      label: plain(row.name),
      ...(row.enabled === false ? { enabled: false } : {}),
    };
  });
  if (openRecent.rows.length > 0) {
    // **Clear Menu**, only while there is anything to clear, set apart from the
    // files it wipes.
    rows.push({ type: "separator" });
    const id = "recent.clear";
    commandMap.set(id, openRecent.clear);
    rows.push({ type: "normal", id, label: plain(L("Clear Menu")) });
  } else {
    // An empty submenu would show Electron's own "(empty)", which is not
    // localized; upstream shows the OS's own placeholder, so a greyed "Empty"
    // stands in for it.
    rows.push({ type: "normal", label: plain(L("Empty")), enabled: false });
  }
  const items = file.items as NativeMenuItem[];
  const openAt = items.findIndex((one) => one.type === "normal" && one.label === plain(L("Open…")));
  const at = openAt >= 0 ? openAt + 1 : 1;
  items.splice(at, 0, { type: "submenu", label: plain(L("Open Recent")), submenu: rows });
}

/**
 * Hands the shell the app's menus as this page builds them, and how their items stand here: the
 * shell keeps the menus for every window and tab, and shows each tab's items as the tab has them
 * (`desktop/appMenu.cjs`). The command list is rebuilt on every render — a caret move changes what
 * Merge would merge — so only what changed is sent.
 */
export function publishNativeMenu(
  entries: readonly MenuEntry[],
  openRecent?: NativeOpenRecent
): void {
  publish(entries, openRecent, true);
}

/**
 * A page whose menus are said apart (`publishMenuShape`) — the annotations' tab — saying which of their items
 * it can run, and running them: `entries` are its own commands, by the ids the app's menus give
 * them — the command, or for a row that is none its words under its menu's heading. Every other item is greyed while it is in front; the menus stay.
 */
export function publishNativeMenuState(
  entries: readonly MenuEntry[],
  openRecent?: NativeOpenRecent
): void {
  // One menu to hold them: only their ids and states cross.
  publish([{ kind: "heading", label: "", opensMenu: true }, ...entries], openRecent, false);
}

/**
 * The app's menus from a page that says apart what it can run of them (`publishNativeMenuState`):
 * what they are made of, and nothing of how they stand here.
 */
export function publishMenuShape(
  entries: readonly MenuEntry[],
  openRecent?: NativeOpenRecent
): void {
  const bridge = desktopBridge();
  if (bridge === undefined) return;
  const built = nativeMenus(entries);
  if (openRecent !== undefined) injectOpenRecent(built.menus, built.commands, openRecent);
  sendShape(bridge, built.menus);
}

let latestIsShape = false;

function publish(
  entries: readonly MenuEntry[],
  openRecent: NativeOpenRecent | undefined,
  asShape: boolean
): void {
  const bridge = desktopBridge();
  if (bridge === undefined) return;
  // The shell's own commands — New Tab, Close Window, the zoom — run in the shell, which tells the
  // page each one it ran so the usage statistics count it by its id, as they do the page's.
  const appCommands = new Map<string, string>();
  for (const entry of entries) {
    if (isMenuAction(entry) && entry.app !== undefined && entry.command !== undefined) {
      appCommands.set(entry.app, entry.command);
    }
  }
  (globalThis as Record<string, unknown>)[APP_COMMAND_ENTRY] = (app: string, via?: string) => {
    const command = appCommands.get(app);
    if (command === undefined) return;
    recordUsage({ kind: "commandUsed", command, via: via === "key" ? "key" : "menu" });
  };
  (globalThis as Record<string, unknown>)[COMMAND_ENTRY] = (id: string, via?: string) => {
    const run = commands.get(id);
    if (run === undefined) return;
    runningRowFrom(via === "key" ? "key" : "menu", run);
    // A command of the menu bar — clicked, or by the key the menu answers itself.
    if (id.startsWith("menu.")) {
      recordUsage({ kind: "commandUsed", command: id, via: via === "key" ? "key" : "menu" });
    }
  };
  const built = nativeMenus(entries);
  commands = built.commands;
  if (openRecent !== undefined) {
    injectOpenRecent(built.menus, built.commands, openRecent, !asShape);
  }
  latest = built.menus;
  latestIsShape = asShape;
  send(bridge);
}

/** The menus as the app's, whatever the page: no state, each item in its resting words. */
export function shapeOf(menus: readonly NativeMenu[]): NativeMenu[] {
  const item = (one: NativeMenuItem): NativeMenuItem => {
    const { enabled: _enabled, checked: _checked, restingLabel, submenu, ...rest } = one;
    return {
      ...rest,
      ...(restingLabel === undefined ? {} : { label: restingLabel }),
      ...(submenu === undefined ? {} : { submenu: submenu.map(item) }),
    };
  };
  return menus.map((menu) => ({ label: menu.label, items: menu.items.map(item) }));
}

/** How the menus' items stand in this page, by id. */
export function stateOf(menus: readonly NativeMenu[]): NativeMenuState["items"] {
  const items: Record<string, { enabled: boolean; checked?: boolean; label?: string }> = {};
  const walk = (list: readonly NativeMenuItem[]) => {
    for (const one of list) {
      if (one.submenu !== undefined) walk(one.submenu);
      if (one.id === undefined) continue;
      items[one.id] = {
        enabled: one.enabled !== false,
        ...(one.checked === undefined ? {} : { checked: one.checked }),
        ...(one.restingLabel !== undefined && one.label !== one.restingLabel
          ? { label: one.label }
          : {}),
      };
    }
  };
  for (const menu of menus) walk(menu.items);
  return items;
}

/**
 * The labels of a Mac's application menu while its keys are away: the shell draws that menu
 * itself then, the system's own being drawn with its keys, and the system's words would be lost
 * with it.
 *
 * @web-only upstream's recorder takes the key before the menu bar, which keeps the system's menu
 */
export interface KeylessAppMenu {
  readonly hide: string;
  readonly hideOthers: string;
  readonly quit: string;
}

/** The menus last built, kept to be sent again when the keys pause or resume. */
let latest: readonly NativeMenu[] | undefined;
let keysPaused = false;
let sentShape = "";

function sendShape(bridge: DesktopBridge, menus: readonly NativeMenu[]): void {
  const shape = shapeOf(menus);
  const text = JSON.stringify(shape);
  if (text === sentShape) return;
  sentShape = text;
  bridge.setMenuShape(shape);
}

function send(bridge: DesktopBridge): void {
  if (latest === undefined) return;
  if (latestIsShape) sendShape(bridge, latest);
  const state: NativeMenuState = keysPaused
    ? {
        items: stateOf(latest),
        keys: false,
        appMenu: {
          hide: L("Hide ByteRipper"),
          hideOthers: L("Hide Others"),
          quit: L("Quit ByteRipper"),
        },
      }
    : { items: stateOf(latest), keys: true };
  const text = JSON.stringify(state);
  if (text === sent) return;
  sent = text;
  bridge.setMenuState(state);
}

/**
 * Takes the native menu's keys away while a shortcut is being typed in Settings, and gives them
 * back after: the key typed is the new shortcut, and must not also run the command the menu bar
 * gives it — ⌘O opening a file under the recorder.
 *
 * @web-only AppKit's recorder takes the key before the menu bar sees it; Electron's menu answers
 * its accelerators itself
 */
export function pauseNativeKeys(paused: boolean): void {
  if (keysPaused === paused) return;
  keysPaused = paused;
  const bridge = desktopBridge();
  if (bridge !== undefined) send(bridge);
}

/** The theme's colours the shell's tab strip takes, as CSS colours. */
export interface TabStripColors {
  /** The strip behind the tabs. */
  readonly strip: string;
  /** The selected tab: the toolbar's own surface, which it runs into. */
  readonly tab: string;
  /** A tab under the pointer, in the dark theme: the surface of a tab with files. */
  readonly tabHover: string;
  /** The page's own surface, an empty tab's. */
  readonly surface: string;
  readonly border: string;
  readonly text: string;
  readonly muted: string;
  /** The app's menus: their surface, their edge, the item under the pointer, a shortcut. */
  readonly menu: string;
  readonly menuBorder: string;
  readonly selection: string;
  readonly faint: string;
  /** Whether the tab is an empty one, whose tab is the page's surface. */
  readonly empty: boolean;
  /**
   * The theme the app is set to — `light`, `dark`, or `system` for the system's — when this page
   * says it: at its start and as its setting changes, never for a change of colours alone.
   */
  readonly scheme?: string;
}

/**
 * Hands the shell the theme's colours for its tab strip, now and whenever the theme changes — the
 * Appearance setting (`data-theme`) or the system's light and dark.
 *
 * @web-only a browser draws its own tabs
 */
export function publishTabColors(): void {
  const bridge = desktopBridge();
  if (bridge?.setTabColors === undefined) return;
  // The shell takes a scheme for the app's choice and turns every window to it, which each page hears
  // as the system's change while it may still be reading the setting: one that answered with the
  // scheme it had would turn the app back, and the windows would go to and fro until all had read.
  let saidScheme: string | undefined;
  const send = () => {
    const scheme = document.documentElement.dataset.theme ?? "system";
    const style = getComputedStyle(document.documentElement);
    const read = (name: string) => resolvedColor(style.getPropertyValue(name).trim());
    bridge.setTabColors?.({
      // The menu, the toolbar and the strip of tabs are one band, a shade under the page
      // (app.css, the shell's toolbar); the selected tab is the heads' surface, which it runs into.
      strip: read("--shell-band"),
      tab: read("--shell-tab-surface"),
      // The tab under the pointer in the dark theme: a tab with files' surface, an empty tab's too.
      tabHover: read("--shell-tab-raised"),
      // The page's surface: an empty tab's tab, which the shell draws before the page has said.
      surface: read("--surface"),
      border: read("--border"),
      text: read("--text"),
      muted: read("--text-muted"),
      // The app's menus' own colours: the shell's menus — the title bar's, a tab's — drawn as they are.
      menu: read("--surface-raised"),
      menuBorder: read("--border-strong"),
      selection: read("--selection"),
      faint: read("--text-faint"),
      empty: document.documentElement.hasAttribute("data-empty-tab"),
      // The theme the app is set to, for what the system draws: a tab's menu, the window buttons.
      ...(scheme === saidScheme ? {} : { scheme }),
    });
    saidScheme = scheme;
  };
  send();
  new MutationObserver(send).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-empty-tab"],
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", send);
}

/**
 * `color` — any CSS colour, a mix among them — as `#rrggbb`, which the shell takes: drawn and read
 * back as a pixel, since a mixed colour computes to `color(srgb …)`.
 */
function resolvedColor(color: string): string {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (context === null) return color;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data;
  // A translucent colour keeps its alpha — the menus' selection is one, laid over their surface,
  // and drawn opaque it was a bright block under light text.
  const parts = a === 255 ? [r, g, b] : [r, g, b, a];
  return `#${parts.map((one) => one.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Hands the shell the words of a text field's right-click menu, now and again
 * whenever the language changes. Electron brings a field no menu at all, and
 * the one the shell builds runs its own editing commands, so only the labels
 * cross: Edit ▸ Cut's word, not the segments dialog's.
 *
 * @web-only the browser brings a field its own menu
 */
export function publishFieldMenu(): void {
  const bridge = desktopBridge();
  if (bridge === undefined) return;
  const send = () =>
    bridge.setFieldMenu({
      cut: plain(L("Cut", { context: "edit" })),
      copy: plain(L("Copy")),
      paste: plain(L("Paste")),
      selectAll: plain(L("Select All")),
    });
  send();
  languageStore.subscribe(send);
}

/**
 * Hands the shell the words of its strip of tabs — the `+`, a tab's ✕ and the tab's own menu — in
 * the page's language, now and whenever it changes (Design/DESKTOP_TABS.md).
 *
 * @web-only a browser draws its own tabs
 */
export function publishTabWords(): void {
  const bridge = desktopBridge();
  if (bridge?.setTabWords === undefined) return;
  const send = () =>
    bridge.setTabWords?.({
      lang: document.documentElement.lang,
      newTab: plain(L("New Tab")),
      closeTab: plain(L("Close Tab")),
      moveTab: plain(L("Move Tab to New Window")),
      mergeAll: plain(L("Merge All Windows")),
      // View ▸ Show Tab Bar as the window stands: the shell says which.
      showTabBar: plain(L("Show Tab Bar")),
      hideTabBar: plain(L("Hide Tab Bar")),
      // The window's menu under the title bar's icon (Windows).
      restore: plain(L("Restore")),
      minimize: plain(L("Minimize")),
      maximize: plain(L("Maximize")),
      close: plain(L("Close")),
    });
  send();
  languageStore.subscribe(send);
}
