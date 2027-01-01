// Tabs in the desktop shell (Design/DESKTOP_TABS.md, T1): a window is a frame — a `BrowserWindow`
// with a tab strip along its top — and each tab is a page in a `WebContentsView` of its own, what
// a window's page was before. The frame shows the selected tab's view under the strip; the other
// tabs stay alive out of the view tree.
//
// What `windows.cjs` calls a window is a tab now: a `Page` here answers what it asks of one —
// `webContents`, `show`, `focus`, the frame's bounds, `close` and `destroy`, and the events
// `focus`, `move`, `resize`, `close` and `closed` — so the workspace, the quit walk and the
// projects keep their own code, one record per tab.
//
// @upstream ByteRipperApp/App/AppDelegate.swift#AppDelegate.newWindowForTab
// @upstream-differs one implementation on every platform, a tab strip of the app's own: AppKit's
//   window tabbing on a Mac, nothing on Windows (the owner's decision, 2026-12-08)

const { EventEmitter } = require("node:events");

/**
 * The strip's height in its CSS pixels, whatever it shows: what its measures add up to
 * (tabstrip.html), laid out at the strip's zoom by `stripOf` rather than reported by its page.
 */
const STRIP_HEIGHT = 36;

/** How far a new frame is cascaded off the one it comes from, as windows.cjs cascades windows. */
const CASCADE = 26;

/** How long a strip is given to say where a tab let go across it goes. */
const STRIP_ANSWER_MS = 300;
/**
 * The toolbar's height in CSS pixels (T8), whatever it shows: its page holds its band to it
 * (`--shell-toolbar-height` in src/app/app.css, held to this by a test), the shell lays the strip
 * under it.
 */
const TOOLBAR_HEIGHT = 43;
/** What a toolbar command may be: the names `src/ui/shell/toolbarState.ts` sends. */
const TOOLBAR_COMMAND = /^[a-zA-Z]{1,40}$/;

/**
 * Where a window torn off `source` at the screen point `point` stands: the source's size as it is
 * when not maximised, the pointer on its strip a little in from the left edge, and the whole of it
 * within `workArea`, title bar first, when one is given.
 */
function tornOffFrame(source, point, workArea, tall = STRIP_HEIGHT, top = 0) {
  const normal = source.getNormalBounds?.() ?? source.getBounds();
  const bounds = source.getBounds();
  const content = source.getContentBounds();
  let width = normal.width;
  let height = normal.height;
  let x = Math.round(point.x - (content.x - bounds.x) - 60);
  let y = Math.round(point.y - (content.y - bounds.y) - top - tall / 2);
  if (workArea !== undefined) {
    width = Math.min(width, workArea.width);
    height = Math.min(height, workArea.height);
    x = Math.max(workArea.x, Math.min(x, workArea.x + workArea.width - width));
    y = Math.max(workArea.y, Math.min(y, workArea.y + workArea.height - height));
  }
  return { x, y, width, height };
}

/** The colours a page may hand the strip: its theme's, by name, each a plain CSS colour. */
const COLOR_NAMES = ["strip", "tab", "border", "text", "muted"];
/** The app's menus' own colours, for the strip's menus to be drawn as the app's are: optional. */
const MENU_COLOR_NAMES = ["menu", "menuBorder", "selection", "faint", "tabHover", "surface"];
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\))$/i;

/**
 * The room round the picture of a dragged tab for the shadow it draws itself, in the window's
 * pixels: the picture's window is this much larger on every side.
 */
const GHOST_MARGIN = 12;

/** The colours in `given` the strip takes, or nothing when one is missing or not a colour. */
function stripColors(given) {
  if (given === null || typeof given !== "object") return undefined;
  const colors = {};
  for (const name of COLOR_NAMES) {
    const value = given[name];
    if (typeof value !== "string" || !COLOR.test(value.trim())) return undefined;
    colors[name] = value.trim();
  }
  for (const name of MENU_COLOR_NAMES) {
    const value = given[name];
    if (typeof value === "string" && COLOR.test(value.trim())) colors[name] = value.trim();
  }
  if (given.empty === true) colors.empty = true;
  return colors;
}

/** Whether `colors` are a dark theme's, by the strip's — the page says it as `#rrggbb`. */
function isDarkTheme(colors) {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(colors.strip);
  if (hex === null) return false;
  const [red, green, blue] = hex.slice(1).map((part) => Number.parseInt(part, 16));
  return (red * 299 + green * 587 + blue * 114) / 1000 < 128;
}

/**
 * Where the title bar, the toolbar, the strip and the selected page stand in a frame whose content
 * is `width` × `height`, down the window in that order (T7, T8). `head` is the title bar's height,
 * nothing where the window has its own; `toolbar` is the window's one toolbar's, nothing where the
 * frame has none.
 */
function frameLayout(width, height, tall = STRIP_HEIGHT, head = 0, toolbar = 0) {
  const top = Math.min(head, Math.max(0, height));
  const bar = Math.min(toolbar, Math.max(0, height - top));
  const y = top + bar;
  const strip = Math.min(tall, Math.max(0, height - y));
  const pageY = y + strip;
  return {
    head: { x: 0, y: 0, width, height: top },
    toolbar: { x: 0, y: top, width, height: bar },
    strip: { x: 0, y, width, height: strip },
    page: { x: 0, y: pageY, width, height: Math.max(0, height - pageY) },
  };
}

/**
 * The tab selected once `closing` goes from `ids`, with `selected` selected now: the selected tab
 * stays when another one closes; the selected one hands over to its right-hand neighbour, or to its
 * left-hand one when it was the last. Nothing when no tab is left.
 *
 * @upstream-differs AppKit's own choice, which upstream leaves to it
 */
function selectedAfterClosing(ids, selected, closing) {
  const rest = ids.filter((id) => id !== closing);
  if (rest.length === 0) return undefined;
  if (selected !== closing && rest.includes(selected)) return selected;
  const at = ids.indexOf(closing);
  return rest[Math.min(Math.max(at, 0), rest.length - 1)];
}

/** The tab `step` places from `selected` along `ids`, round the ends. */
function cycled(ids, selected, step) {
  if (ids.length === 0) return undefined;
  const at = Math.max(0, ids.indexOf(selected));
  return ids[(((at + step) % ids.length) + ids.length) % ids.length];
}

/**
 * The step through the tabs a key asks for, from Electron's `before-input-event` input, or
 * nothing: Ctrl+Tab and Ctrl+Page Down the next tab, Ctrl+Shift+Tab and Ctrl+Page Up the one
 * before, on every platform, as AppKit's ⌃Tab and a Windows application's. Ctrl+1…9 are the
 * tools' (Tools ▸ …), so a tab is not chosen by number.
 *
 * @upstream-differs AppKit's Show Next Tab / Show Previous Tab answer ⌃Tab and ⌃⇧Tab; Ctrl+Page
 *   Down / Up are Windows' own
 */
function tabStep(input) {
  // A key going down is `keyDown`, or `rawKeyDown` where Chromium has not made a character of it.
  const down = input?.type === "keyDown" || input?.type === "rawKeyDown";
  if (!down || input.control !== true || input.alt === true) return undefined;
  if (input.meta === true) return undefined;
  if (input.key === "Tab") return input.shift === true ? -1 : 1;
  if (input.shift === true) return undefined;
  if (input.key === "PageDown") return 1;
  if (input.key === "PageUp") return -1;
  return undefined;
}

/**
 * @param deps.BrowserWindow Electron's
 * @param deps.WebContentsView Electron's
 * @param deps.ipcMain Electron's, for the strip's requests
 * @param deps.frameOptions the `BrowserWindow` options of a frame at `bounds` (or the launch size)
 * @param deps.strip `{ file, preload }`: the strip's page and its preload
 * @param deps.words the strip's words until the app says its own (`setWords`): `{ newTab, closeTab }`
 * @param deps.cascade where a frame cascaded off `bounds` stands, kept on its display (windows.cjs,
 *   `cascadeFrom`, as New Window cascades)
 * @param deps.newTab makes a tab beside the page given, selected
 * @param deps.quit the app's quit walk, for the last frame closing
 * @param deps.mayClose whether a tab may close now: asked in its page, or nothing said for a page
 *   with nothing to ask about (`windows.cjs`)
 * @param deps.titled the window's title bar is the strip's (T7): the menu drawn in it, the
 *   system's window buttons over its right end
 * @param deps.titleHeight the height of that title row, so a frame is laid out right before its
 *   strip has said how tall it is
 * @param deps.isDark whether the app is in the dark theme now
 * @param deps.palette the colours of the dark theme or the light one, until a page has said them
 */
/**
 * The app's choice of whether a window of one tab shows its strip, held for the life of the
 * process: what a test, or a shell that keeps it nowhere, is given.
 */
function memoryTabBar(initial = false) {
  let shown = initial;
  return {
    shows: () => shown,
    keep: (value) => {
      shown = value === true;
    },
  };
}

function makeFrames({
  BrowserWindow,
  WebContentsView,
  ipcMain,
  frameOptions,
  strip,
  toolbar = undefined,
  words: givenWords,
  cascade = (bounds) => ({ ...bounds, x: bounds.x + CASCADE, y: bounds.y + CASCADE }),
  cursor,
  workAreaAt,
  titled = false,
  titleHeight = 0,
  tabBar = memoryTabBar(),
  isDark = undefined,
  palette = undefined,
}) {
  /** Every frame, and each page by its contents. */
  const frames = new Set();
  /** The app's zoom level, which the strips take as the pages do: the tabs as large as the page. */
  let zoomLevel = 0;
  /** The strip's words, in the language the app is set to once a page has said it. */
  let words = givenWords;
  let fronts = 0;
  const pages = new Map();
  /** Each strip's contents → its frame. */
  const strips = new Map();
  /** Each title bar's contents → its frame: the menu's requests come from there and nowhere else. */
  const heads = new Map();
  /** Each toolbar's contents → its frame (T8): its commands come from there and nowhere else. */
  const bars = new Map();
  let newTab = () => undefined;
  let quit = () => undefined;
  /** Whether a tab may close, asked in its page; nothing said, the page's own word is taken. */
  let mayClose = () => undefined;
  /**
   * The size a tab of the app's own kinds last had in a window of its own (`ownSize.read(kind)`,
   * `ownSize.keep(kind, bounds)`), given by the windows once registered.
   */
  let ownSize;
  /** Hears that the tabs of `frame` changed in number, or its strip was shown or hidden. */
  let tabsChanged = () => undefined;

  /** The colours a page last said in each theme, by whether it is dark, and the last said at all. */
  const said = new Map();
  let lastSaid;

  /** The colours of the theme in force, as a page last said them, or else the shell's own. */
  function themeColors() {
    if (isDark === undefined) return lastSaid;
    const dark = isDark();
    return said.get(dark) ?? palette?.(dark) ?? lastSaid;
  }

  /**
   * The colours `frame`'s strip is drawn in: its selected tab's, once its page has said them. A tab
   * just made, which is empty, takes the theme's with its tab the page's surface — the empty tab's —
   * so it is not drawn in a tab with files' colour first.
   *
   * A page out of its window hears the system's theme change only once it is shown again. Colours it
   * said in the other theme are passed over for the theme's own, its tab as it has it, so the window
   * is not drawn in the old theme until the page catches up.
   */
  function colorsOf(frame) {
    return colorsFor(frame.selected);
  }

  /** The colours of `page`'s tab in the theme in force; of an empty tab's where there is none. */
  function colorsFor(page) {
    const own = page?.colors;
    const theme = themeColors();
    if (theme === undefined) return own;
    if (own !== undefined && isDarkTheme(own) === isDarkTheme(theme)) return own;
    const empty = own === undefined || own.empty === true;
    return { ...theme, tab: (empty ? theme.surface : theme.tabHover) ?? theme.tab };
  }

  /** What `frame`'s window and its tabs show where nothing is drawn yet, in the theme in force. */
  function paintGround(frame) {
    if (frame.window.isDestroyed()) return;
    const colors = colorsOf(frame);
    if (colors === undefined) return;
    frame.window.setBackgroundColor?.(colors.tab);
    if (colors.surface === undefined) return;
    for (const page of frame.tabs) {
      if (!page.destroyed) page.view.setBackgroundColor?.(colors.surface);
    }
  }

  /** The frame's tabs as its strip shows them. */
  function stripState(frame) {
    return {
      tabs: frame.tabs.map((page) => ({
        id: page.id,
        title: page.webContents.isDestroyed() ? "" : page.webContents.getTitle() || "ByteRipper",
        // The app's own tabs wear their picture before the name, as upstream's do; the Agent's
        // is filled while an agent is connected (upstream's `tabSymbol`).
        ...(page.own === undefined ? {} : { own: page.own }),
        ...(page.own === "agent"
          ? { connected: page.toolbarState?.agent?.connected === true }
          : {}),
      })),
      selected: frame.selected?.id,
      // The selected tab has a dialog up: the strip takes nothing until it goes.
      modal: held(frame),
      words,
      // The window's menu offers Restore or Maximize by it.
      maximized: frame.window.isMaximized?.() === true,
      // The app's zoom, which the strip is drawn at: what it says in window pixels it scales by it.
      zoom: frame.strip.webContents.isDestroyed()
        ? 1
        : (frame.strip.webContents.getZoomFactor?.() ?? 1),
      colors: colorsOf(frame),
      // The title bar is the strip's (T7): the selected tab's menu.
      titled,
      menu: titled ? describeMenu(frame.selected?.menu) : undefined,
    };
  }

  function refresh(frame) {
    if (frame.window.isDestroyed()) return;
    const state = stripState(frame);
    for (const view of [frame.strip, frame.head]) {
      if (view !== undefined && !view.webContents.isDestroyed()) {
        view.webContents.send("strip:state", state);
      }
    }
    sendShadow(frame);
    const title = frame.selected?.webContents.getTitle();
    frame.window.setTitle(title || "ByteRipper");
  }

  function layout(frame) {
    if (frame.window.isDestroyed()) return;
    const { width, height } = frame.window.getContentBounds();
    const page = frame.selected;
    const placed = frameLayout(
      width,
      height,
      stripOf(frame),
      titled ? titleHeight : 0,
      barOf(frame)
    );
    // A tab being dragged keeps its strip where the drag began: the strip's page holds the press
    // in its own coordinates, and a strip moved under it would read as the tab pulled off.
    if (frame.lifted === true && frame.liftY !== undefined) {
      placed.strip = { ...placed.strip, y: frame.liftY };
    }
    frame.stripY = placed.strip.y;
    // A tab dragged: the strip's view from where it stands down over the rest of the window, the
    // tabs where they were; a tab pulled off the strip's line is a window of its own (the ghost).
    const whole = { x: 0, y: 0, width, height };
    const below = { x: 0, y: placed.strip.y, width, height: Math.max(0, height - placed.strip.y) };
    // A tab's menu open on the strip: the same, for the list to hang over the page.
    frame.strip.setBounds(frame.lifted === true || frame.spread === true ? below : placed.strip);
    // A menu dropped down from the title bar: the same, for the list to hang over the page.
    frame.head?.setBounds(frame.covered === true ? whole : placed.head);
    // A list dropped from the toolbar: its view from where it stands down over the window.
    const fromBar = {
      x: 0,
      y: placed.toolbar.y,
      width,
      height: Math.max(0, height - placed.toolbar.y),
    };
    frame.bar?.setBounds(frame.barCovered === true ? fromBar : placed.toolbar);
    page?.view.setBounds(placed.page);
    frame.placed = placed;
    sendShadow(frame);
  }

  /**
   * Tells the views over the selected tab's page — the strip, the title bar, the toolbar — where
   * the panel raised in it stands, each in its own CSS pixels from its own top, or that none is:
   * each draws the panel's shadow on over itself, so the panel lies over the whole window.
   */
  /** What each view was last told of a raised panel's shadow, as its JSON. */
  const shadowsSent = new WeakMap();

  function sendShadow(frame) {
    const placed = frame.placed;
    if (placed === undefined || frame.window.isDestroyed()) return;
    const shadow = frame.selected?.shadow;
    const views = [
      [frame.strip, placed.strip.y, "strip:shadow"],
      [frame.head, placed.head.y, "strip:shadow"],
      [frame.bar, placed.toolbar.y, "bar:shadow"],
    ];
    for (const [view, y, channel] of views) {
      if (view === undefined || view.webContents.isDestroyed()) continue;
      const zoom = view.webContents.getZoomFactor?.() ?? 1;
      const edges =
        shadow === undefined
          ? null
          : {
              left: shadow.left / zoom,
              right: shadow.right / zoom,
              top: (placed.page.y + shadow.top - y) / zoom,
            };
      // Only what changed: a view starts with no shadow, and is told nothing until one comes.
      const text = JSON.stringify(edges);
      if ((shadowsSent.get(view.webContents) ?? "null") === text) continue;
      shadowsSent.set(view.webContents, text);
      view.webContents.send(channel, edges);
    }
  }

  /** Shows `page` in its frame: its view under the strip, its menu, its title. */
  function select(page, keepBehind = false) {
    const frame = page.frame;
    if (page.destroyed || frame.window.isDestroyed()) return;
    const was = frame.selected;
    if (was !== page) {
      // A tab brought forward under a drag keeps the page the drag came from in the window,
      // under the new one: a view taken out of its window ends the drag it began. Any other
      // change lets it go, unless it is the one coming forward.
      if (!keepBehind) dropBehind(frame, page);
      if (keepBehind && frame.behind === undefined && was !== undefined && !was.destroyed) {
        frame.behind = was;
      } else if (was !== undefined && !was.destroyed && was !== frame.behind) {
        // Shown at once, a tab just made too: the toolbar is the window's (T8), and stays
        // while the page draws.
        frame.window.contentView.removeChildView(was.view);
      }
      frame.selected = page;
      // Before its view is in the window: the ground under it is the theme's now, not the one the
      // tab was left in.
      paintGround(frame);
      // Under the strip, which lies over it whole while a tab is dragged (`strip:lift`); over
      // the page kept behind, which stays at the bottom. That one is in the window already.
      if (frame.behind === page) frame.behind = undefined;
      else frame.window.contentView.addChildView(page.view, frame.behind === undefined ? 0 : 1);
    }
    tellBar(frame);
    // The tab's menu bar: the app's, with this tab's items as it has them. It is never taken away;
    // the views are laid out again after it all the same, as Electron reports no resize.
    if (process.platform !== "darwin") showMenu(frame.window, page.menu);
    layout(frame);
    refresh(frame);
    if (keyboardTo(frame, page.webContents) && was !== page) page.emit("focus");
  }

  /**
   * The keyboard to `contents`, a view of `frame`'s window — only while that window is the one in
   * front. Answers whether it went.
   *
   * Every keyboard move inside a window goes through here; only `focusPage`, a tab asked for by
   * the reader, brings a window forward. On Windows focusing a view's contents activates its
   * window, so a move made for a window no longer in front — a focus event heard late, a menu
   * folded after the reader went elsewhere — would take the front back from wherever it went: two
   * restored windows once traded it for ever, and from every other application with them.
   */
  function keyboardTo(frame, contents) {
    if (frame.window.isDestroyed() || contents.isDestroyed() || !frame.window.isFocused()) {
      return false;
    }
    contents.focus();
    return true;
  }

  /** The keyboard back to `frame`'s selected tab, while its window is in front. */
  function keyboardToPage(frame) {
    const page = frame.selected;
    if (page === undefined || page.destroyed) return false;
    return keyboardTo(frame, page.webContents);
  }

  /** The page kept under the selected one by a drag (`select`) out of the window, but `except`. */
  function dropBehind(frame, except) {
    const behind = frame.behind;
    if (behind === undefined || behind === except) return;
    frame.behind = undefined;
    if (behind.destroyed || frame.window.isDestroyed()) return;
    try {
      frame.window.contentView.removeChildView(behind.view);
    } catch {
      // A view already out of the tree.
    }
  }

  /**
   * `menu` as `window`'s: in its menu bar, or — the title bar being the strip's — held by the
   * window for its keys and drawn by the strip.
   */
  function showMenu(window, menu) {
    // Never none: the menu bar is the app's, there whatever the tab (`appMenu.cjs`). A tab whose
    // menu is not built yet leaves the window's as it is, until its own is.
    if (menu !== undefined && menu !== null) window.setMenu(menu);
    if (titled) window.setMenuBarVisibility?.(false);
  }

  /** `menu` as the strip draws it: what each item says and whether it can be chosen. */
  function describeMenu(menu) {
    if (menu === undefined || menu === null) return undefined;
    const keys = accessKeys(menu.items);
    return menu.items.map((item, at) => ({
      label: item.label ?? "",
      text: keys[at].text,
      access: keys[at].access,
      accessAt: keys[at].accessAt,
      type: item.type ?? "normal",
      enabled: item.enabled !== false,
      checked: item.checked === true,
      visible: item.visible !== false,
      accelerator: typeof item.accelerator === "string" ? item.accelerator : undefined,
      submenu: describeMenu(item.submenu),
    }));
  }

  /**
   * Each item's text without its `&`, and its access key: the letter after a `&`, or else the
   * first letter of its text no item before it has taken, as Windows gives a menu without them.
   */
  function accessKeys(items) {
    const taken = new Set();
    const keys = items.map((item) => {
      const label = item.label ?? "";
      let text = "";
      let accessAt;
      for (let at = 0; at < label.length; at++) {
        if (label[at] === "&" && label[at + 1] === "&") {
          text += "&";
          at++;
        } else if (label[at] === "&" && at + 1 < label.length) {
          accessAt ??= text.length;
        } else text += label[at];
      }
      return { text, accessAt, shown: item.visible !== false && item.type !== "separator" };
    });
    for (const key of keys) {
      if (!key.shown || key.accessAt === undefined) continue;
      key.access = key.text[key.accessAt].toLowerCase();
      taken.add(key.access);
    }
    for (const key of keys) {
      if (!key.shown || key.access !== undefined) continue;
      const at = [...key.text].findIndex(
        (one) => /[\p{L}\p{N}]/u.test(one) && !taken.has(one.toLowerCase())
      );
      if (at < 0) continue;
      key.accessAt = at;
      key.access = key.text[at].toLowerCase();
      taken.add(key.access);
    }
    return keys.map(({ text, access, accessAt }) => ({ text, access, accessAt }));
  }

  /**
   * The menu's keys in a page of a titled frame (T7), before the page sees them: Alt pressed and
   * let go alone, or F10, takes the keyboard to the title bar's menu; Alt and a menu's access key
   * opens that menu.
   */
  function menuKey(frame, event, input) {
    // Not while a tab is dragged: a list dropped then would lie over the lifted strip.
    if (!titled || held(frame) || frame.lifted === true) return;
    const plainAlt = input.alt && !input.control && !input.meta;
    if (input.type === "keyDown") {
      if (input.key === "Alt") {
        frame.altAlone = !input.control && !input.meta && !input.shift && !input.isAutoRepeat;
        return;
      }
      frame.altAlone = false;
      // Alt+Space: the window's menu, under the app's icon.
      if (plainAlt && !input.shift && input.code === "Space") {
        event.preventDefault();
        menuKeys(frame, "window");
        return;
      }
      if (input.key === "F10" && !input.alt && !input.control && !input.meta && !input.shift) {
        event.preventDefault();
        menuKeys(frame);
        return;
      }
      const letter = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(input.code ?? "");
      if (plainAlt && !input.shift && letter !== null) {
        const key = (letter[1] ?? letter[2]).toLowerCase();
        const menu = describeMenu(frame.selected?.menu) ?? [];
        const at = menu.findIndex(
          (one) => one.visible && one.submenu !== undefined && one.access === key
        );
        if (at < 0) return;
        event.preventDefault();
        menuKeys(frame, at);
      }
    } else if (input.type === "keyUp" && input.key === "Alt") {
      const alone = frame.altAlone === true;
      frame.altAlone = false;
      if (!alone) return;
      event.preventDefault();
      menuKeys(frame);
    }
  }

  /** The keyboard to `frame`'s title bar menu: its first title, or the menu `at` opened. */
  function menuKeys(frame, at) {
    const head = (frame.head ?? frame.strip).webContents;
    if (!keyboardTo(frame, head)) return;
    head.send("strip:menukeys", at ?? null);
  }

  /** The item at `path` — indices down the menu — of `frame`'s selected tab's menu, chosen. */
  function runMenu(frame, path) {
    const page = frame.selected;
    if (page === undefined || page.destroyed || !Array.isArray(path) || path.length === 0) return;
    let items = page.menu?.items;
    let item;
    for (const at of path) {
      if (!Number.isInteger(at)) return;
      item = items?.[at];
      items = item?.submenu?.items;
    }
    if (item === undefined || item.enabled === false || item.visible === false) return;
    if (item.submenu !== undefined && item.submenu !== null) return;
    if (item.type === "separator") return;
    // As the menu bar would: the role run, or the click, with its window and page, the page
    // given the keyboard back first.
    keyboardToPage(frame);
    item.click(undefined, frame.window, page.webContents);
  }

  /** The frame's strip's height in the window's pixels: a constant at its zoom, as the toolbar's. */
  function stripOf(frame) {
    if (!stripShown(frame)) return 0;
    if (frame.strip.webContents.isDestroyed()) return STRIP_HEIGHT;
    return Math.ceil(STRIP_HEIGHT * (frame.strip.webContents.getZoomFactor?.() ?? 1));
  }

  /**
   * Whether `frame` shows its strip: always with several tabs; with one, as it was last shown or
   * hidden — by View ▸ Show Tab Bar in it, or the app's choice when it came to one tab.
   *
   * @upstream-differs AppKit's `NSWindowTabGroup.isTabBarVisible`, which upstream leaves to it
   */
  function stripShown(frame) {
    return frame.tabs.length > 1 || frame.showsStrip === true;
  }

  /**
   * The frame's tabs changed in number, or its strip was shown or hidden: the strip laid in or
   * out, the toolbar told whether it carries the tab's title, the menus' Show Tab Bar told.
   */
  function counted(frame) {
    if (frame.window.isDestroyed()) return;
    layout(frame);
    tellBar(frame);
    tabsChanged(frame);
  }

  /**
   * View ▸ Show Tab Bar and Hide Tab Bar in `page`'s window: its strip shown or hidden, which only
   * a window of one tab may; the choice is the app's for every window to come, and for a window
   * left with one tab, as AppKit keeps it (`NSWindowTabbingShoudShowTabBarKey`).
   *
   * @upstream-differs AppKit's `toggleTabBar:`, which upstream's View menu takes from the system
   */
  function toggleTabBar(page) {
    if (page === undefined || page.destroyed) return;
    const frame = page.frame;
    if (frame.tabs.length !== 1 || frame.window.isDestroyed()) return;
    frame.showsStrip = !stripShown(frame);
    tabBar.keep(frame.showsStrip);
    counted(frame);
  }

  /**
   * The frame's toolbar's height in the window's pixels: a constant at its zoom, never measured
   * from what the toolbar shows; nothing without one.
   */
  function barOf(frame) {
    if (frame.bar === undefined || frame.bar.webContents.isDestroyed()) return 0;
    return Math.ceil(TOOLBAR_HEIGHT * (frame.bar.webContents.getZoomFactor?.() ?? 1));
  }

  /**
   * The selected tab's toolbar to the frame's (T8): its own state, or — a tab that has not said
   * it yet — the one shown before it with every control disabled.
   */
  function tellBar(frame) {
    const bar = frame.bar;
    if (bar === undefined || bar.webContents.isDestroyed() || frame.window.isDestroyed()) return;
    const page = frame.selected;
    let state = page?.toolbarState;
    if (state === undefined && frame.barState !== undefined) state = inert(frame.barState);
    if (state === undefined) return;
    if (page?.toolbarState !== undefined) frame.barState = page.toolbarState;
    // A tab of the app's own alone in a window whose strip is hidden says its name in the toolbar,
    // as upstream's does in the title bar's toolbar.
    // @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.follow
    // @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.show
    const title =
      page !== undefined && page.own !== undefined && !stripShown(frame)
        ? {
            text: page.webContents.isDestroyed() ? "" : page.webContents.getTitle(),
            own: page.own,
          }
        : undefined;
    // A dialog up in the tab holds the toolbar under its shade, as it does the strip.
    const modal = held(frame);
    bar.webContents.send("bar:state", {
      ...state,
      ...(title === undefined ? {} : { title }),
      ...(modal ? { modal } : {}),
    });
  }

  /** A toolbar's state with every control disabled. */
  function inert(state) {
    const items = Array.isArray(state.items)
      ? state.items.map((item) => ({ ...item, disabled: true }))
      : [];
    return { ...state, items, inert: true };
  }

  /** A frame of its own, at `bounds`. */
  function newFrame(bounds, shown = true) {
    const window = new BrowserWindow({ ...frameOptions(bounds), show: shown });
    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: strip.preload,
      },
    });
    // See-through where the strip draws nothing, for while it covers the window (`strip:lift`).
    view.setBackgroundColor?.("#00000000");
    // A window of one tab shows its strip as the app last chose, as AppKit's new windows do.
    const frame = {
      window,
      strip: view,
      tabs: [],
      selected: undefined,
      showsStrip: tabBar.shows(),
    };
    frames.add(frame);
    strips.set(view.webContents, frame);
    window.contentView.addChildView(view);
    // The window's one toolbar (T8): the app's page in its toolbar part, over the strip so a list
    // dropped from it hangs over the tabs, under the title bar so the menu's hangs over it.
    if (toolbar !== undefined) {
      const bar = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          preload: toolbar.preload,
        },
      });
      bar.setBackgroundColor?.("#00000000");
      frame.bar = bar;
      bars.set(bar.webContents, frame);
      window.contentView.addChildView(bar);
      bar.webContents.on("did-finish-load", () => {
        bar.webContents.setZoomLevel?.(zoomLevel);
        frame.barCovered = false;
        layout(frame);
        tellBar(frame);
      });
      // Gone with a list down, it would lie over the whole window and take every click.
      bar.webContents.on("render-process-gone", () => {
        frame.barCovered = false;
        layout(frame);
        if (!bar.webContents.isDestroyed()) bar.webContents.reload();
      });
      bar.webContents.on("before-input-event", (event, input) => {
        if (!stepKey(frame, event, input)) menuKey(frame, event, input);
      });
      bar.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      bar.webContents.on("will-navigate", (event) => event.preventDefault());
      void bar.webContents.loadURL(toolbar.url);
    }
    // The title bar with the menu (T7): a view of the same page in its other part, over the strip
    // so a list dropped from it hangs over the tabs too.
    if (titled) {
      const head = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          preload: strip.preload,
        },
      });
      head.setBackgroundColor?.("#00000000");
      frame.head = head;
      heads.set(head.webContents, frame);
      window.contentView.addChildView(head);
      head.webContents.on("did-finish-load", () => {
        frame.covered = false;
        layout(frame);
        refresh(frame);
      });
      // Gone with a list down, it would lie over the whole window and take every click.
      head.webContents.on("render-process-gone", () => {
        frame.covered = false;
        layout(frame);
        if (!head.webContents.isDestroyed()) head.webContents.reload();
      });
      head.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      head.webContents.on("will-navigate", (event) => event.preventDefault());
      void head.webContents.loadFile(strip.file, { query: { part: "head" } });
    }
    view.webContents.on("did-finish-load", () => {
      view.webContents.setZoomLevel?.(zoomLevel);
      // A strip loaded again knows of no drag, nor of a tab's menu: one the main process still
      // holds is over, or the strip would lie over the window and take every click.
      frame.spread = false;
      endLift(frame);
      layout(frame);
      refresh(frame);
    });
    view.webContents.on("render-process-gone", () => {
      frame.spread = false;
      endLift(frame);
      layout(frame);
    });
    view.webContents.on("before-input-event", (event, input) => stepKey(frame, event, input));
    // The strip shows the app's tabs and nothing else.
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (event) => event.preventDefault());
    void view.webContents.loadFile(strip.file);
    // The order the frames were last in front, for a tab let go where strips overlap.
    frame.frontAt = ++fronts;
    // The window in front: its tab has the keyboard and is told so. A focus heard once the window
    // is no longer in front moves nothing (`keyboardTo`).
    window.on("focus", () => {
      frame.frontAt = ++fronts;
      if (keyboardToPage(frame)) frame.selected.emit("focus");
    });
    window.on("resize", () => {
      layout(frame);
      for (const page of frame.tabs) page.emit("resize");
    });
    // The window's menu offers Restore or Maximize as the window stands.
    window.on("maximize", () => {
      layout(frame);
      refresh(frame);
    });
    window.on("unmaximize", () => {
      layout(frame);
      refresh(frame);
    });
    window.on("enter-full-screen", () => layout(frame));
    window.on("leave-full-screen", () => layout(frame));
    window.on("move", () => {
      for (const page of frame.tabs) page.emit("move");
    });
    // A tab of the app's own standing alone keeps the size the reader gives its window — never one
    // a window of several tabs gave it (`resized` is the end of a resize by hand).
    // @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.keepOwnSize
    window.on("resized", () => {
      const alone = frame.tabs.length === 1 ? frame.tabs[0] : undefined;
      if (alone?.own === undefined || window.isMaximized() || window.isFullScreen()) return;
      ownSize?.keep(alone.own, window.getBounds());
    });
    // Moved, it keeps the place too, with the size that is its own already.
    // @upstream ByteRipperApp/Notes/NotesWindowController.swift#NotesWindowController.init
    window.on("moved", () => {
      const alone = frame.tabs.length === 1 ? frame.tabs[0] : undefined;
      if (alone?.own === undefined || window.isMaximized() || window.isFullScreen()) return;
      ownSize?.keep(alone.own, { ...window.getBounds(), ...ownSize.read(alone.own) });
    });
    // The ✕ and Close Window: every tab closes, each asking about its own work. In the last
    // frame that is the quit, which asks every tab and writes the workspace first.
    window.on("close", (event) => {
      if (frame.tabs.length === 0) return;
      event.preventDefault();
      void closeFrame(frame);
    });
    // The reader gone to another app mid-drag let go somewhere the strip never heard.
    window.on("blur", () => {
      if (frame.lifted === true) endLift(frame);
    });
    window.on("closed", () => {
      if (ghost?.frame === frame) dropGhost();
      frames.delete(frame);
      // The hidden window the drag's picture is drawn in is a window too: kept past the last
      // frame, it would keep the app running with nothing on screen.
      if (frames.size === 0 && ghostWindow !== undefined && !ghostWindow.isDestroyed()) {
        ghostWindow.destroy();
      }
      strips.delete(view.webContents);
      for (const page of [...frame.tabs]) page.destroy();
      if (!view.webContents.isDestroyed()) view.webContents.close();
      // A view does not close its contents itself.
      if (frame.bar !== undefined) {
        bars.delete(frame.bar.webContents);
        if (!frame.bar.webContents.isDestroyed()) frame.bar.webContents.close();
      }
      if (frame.head !== undefined) {
        heads.delete(frame.head.webContents);
        if (!frame.head.webContents.isDestroyed()) frame.head.webContents.close();
      }
    });
    layout(frame);
    return frame;
  }

  /** Ctrl+Tab and its kin, in the page or in the strip: the tab they ask for, selected. */
  function stepKey(frame, event, input) {
    const step = tabStep(input);
    if (step === undefined) return false;
    event.preventDefault();
    if (frame.tabs.length < 2 || held(frame)) return true;
    const ids = frame.tabs.map((page) => page.id);
    const next = frame.tabs.find((page) => page.id === cycled(ids, frame.selected?.id, step));
    if (next !== undefined) focusPage(next);
    return true;
  }

  /** `page` selected and its window brought forward: the one move that may take the front. */
  function focusPage(page) {
    select(page);
    if (page.frame.window.isMinimized()) page.frame.window.restore();
    page.frame.window.focus();
    // The tab in front, told so even when it was selected already: a tab made a moment ago was
    // selected before anyone listened, and a Mac's menu bar follows this.
    if (keyboardTo(page.frame, page.webContents)) page.emit("focus");
  }

  /**
   * The page in `view`, the frame's tab after `after` — or its last — and selected; `behind`, the
   * one selected stays so, its focus with it, as a tab opened in the background does.
   */
  function attach(frame, view, after, own = undefined, behind = false) {
    const page = Object.assign(new EventEmitter(), {
      id: view.webContents.id,
      view,
      frame,
      webContents: view.webContents,
      menu: undefined,
      destroyed: false,
      /** While a close waits for the page's word: settles it, true once it has gone. */
      settle: undefined,
      /** The app's own kind a tab of it shows (the annotations). */
      own,
      /** What its toolbar shows (T8), once its page has said it. */
      toolbarState: undefined,
    });
    // A page closed by itself leaves the frame as a closed tab does. (A crashed one stays, as a
    // window's crashed page did.)
    view.webContents.once("destroyed", () => finish(page));
    // Its dialog has gone with it, and holds the strip no more: the tab can be closed.
    view.webContents.on("render-process-gone", () => setModal(page, false));
    // A tab moves between frames (T3), so everything below asks for its frame as it is now.
    view.webContents.on("page-title-updated", () => {
      refresh(page.frame);
      // The name an app tab says in the toolbar while the strip is hidden.
      if (page.own !== undefined && page.frame.selected === page) tellBar(page.frame);
    });
    view.webContents.on("before-input-event", (event, input) => {
      if (!stepKey(page.frame, event, input)) menuKey(page.frame, event, input);
    });
    Object.assign(page, {
      // Which frame the tab is in, where on its strip, and whether it is the one shown: what the
      // workspace records of it (windows.cjs, `inStripOrder`).
      frameKey: () => page.frame,
      tabIndex: () => page.frame.tabs.indexOf(page),
      isSelectedTab: () => page.frame.selected === page,
      isDestroyed: () => page.destroyed,
      isFocused: () =>
        !page.destroyed && page.frame.selected === page && page.frame.window.isFocused(),
      isMinimized: () => page.frame.window.isMinimized(),
      restore: () => page.frame.window.restore(),
      getBounds: () => page.frame.window.getBounds(),
      getNormalBounds: () => page.frame.window.getNormalBounds(),
      show() {
        if (page.destroyed) return;
        select(page);
        page.frame.window.show();
      },
      focus() {
        if (!page.destroyed) focusPage(page);
      },
      setMenu(menu) {
        page.menu = menu;
        if (page.frame.selected === page && process.platform !== "darwin") {
          showMenu(page.frame.window, menu);
          layout(page.frame);
        }
        // The strip draws it in the title bar.
        if (titled && page.frame.selected === page) refresh(page.frame);
      },
      // The tab's ✕, Close on an empty tab: asked first whether the app goes with it — the last
      // tab of the last frame is the quit — and otherwise the tab goes once its page agrees.
      // In the one queue with the frames' closes (`closeFrame`): whether this tab's close is the
      // quit — the last dump going — is decided at its turn, not while another close still asks.
      close() {
        if (page.destroyed) return Promise.resolve(true);
        // Asked again while it waits or asks — a second ✕ — it is that close.
        if (page.queued !== undefined) return page.queued;
        const queued = inTurn(() => closeTab(page), false);
        page.queued = queued;
        void queued.finally(() => {
          if (page.queued === queued) page.queued = undefined;
        });
        return queued;
      },
      // Asking nothing, its page told that it goes; settles once it has.
      leave() {
        if (page.destroyed || view.webContents.isDestroyed()) return Promise.resolve();
        const gone = new Promise((resolve) => {
          page.once("closed", resolve);
        });
        letGo(page);
        return gone;
      },
      // At once, asking nothing and telling its page nothing: what is left of a quit, and of a
      // project replacing every window, once the pages had their moment.
      destroy() {
        if (page.destroyed) return;
        finish(page);
        if (!view.webContents.isDestroyed()) view.webContents.close();
      },
    });
    const at = after === undefined ? -1 : frame.tabs.indexOf(after);
    frame.tabs.splice(at < 0 ? frame.tabs.length : at + 1, 0, page);
    pages.set(view.webContents, page);
    if (behind && frame.selected !== undefined && !frame.selected.destroyed) refresh(frame);
    else select(page);
    counted(frame);
    return page;
  }

  /** Closes `page` once its page agrees; answers whether it went. */
  function closeAsking(page) {
    if (page.destroyed) return Promise.resolve(true);
    // A close asked for again while the page is still answering waits for the same answer.
    // The promise is held before the page is asked, so an answer that comes at once is not left
    // behind as a stale one.
    if (page.closing !== undefined) return page.closing;
    const closing = new Promise((resolve) => {
      page.settle = (gone) => {
        page.closing = undefined;
        resolve(gone);
      };
    });
    page.closing = closing;
    void askPage(page);
    return closing;
  }

  /**
   * `page` asked whether it may close: by the app, in the page itself (`windows.cjs`, `mayClose`),
   * and by the page's own `beforeunload` where the app has nothing to ask of it.
   */
  async function askPage(page) {
    let agreed = false;
    try {
      agreed = await mayClose(page);
    } catch (error) {
      // A question that failed is no word to go: the tab stays, and may be closed again.
      console.error("a tab's close could not be asked:", error);
    }
    if (page.destroyed) return;
    if (agreed === true) letGo(page);
    else if (agreed === false) stayed(page.webContents);
    else page.webContents.close({ waitForBeforeUnload: true });
  }

  /**
   * Closes `page`, asked already: its page hears that it goes (`pagehide`), which a plain close
   * does not tell it, and its `beforeunload` asks nothing again (`agreed`). The page goes first and
   * the tab with it (`finish`, by "destroyed"). Chromium lets a page that hangs half a second for
   * that, and one whose process has gone none.
   */
  function letGo(page) {
    page.agreed = true;
    page.webContents.close({ waitForBeforeUnload: true });
  }

  /** The page's word on leaving was to stay: its close is over. */
  function stayed(contents) {
    const page = pages.get(contents);
    const settle = page?.settle;
    if (page !== undefined) page.settle = undefined;
    settle?.(false);
  }

  /** The tab gone: out of its frame, the next one selected, and the frame with it when empty. */
  function finish(page) {
    if (page.destroyed) return;
    page.destroyed = true;
    pages.delete(page.webContents);
    const frame = page.frame;
    const next = takeOut(page);
    page.emit("closed");
    const settle = page.settle;
    page.settle = undefined;
    settle?.(true);
    leave(frame, next);
  }

  /** `page` out of its frame's strip and view tree; answers the tab its frame selects next. */
  function takeOut(page) {
    const frame = page.frame;
    const ids = frame.tabs.map((one) => one.id);
    const next = selectedAfterClosing(ids, frame.selected?.id, page.id);
    frame.tabs.splice(frame.tabs.indexOf(page), 1);
    if (!frame.window.isDestroyed()) {
      try {
        frame.window.contentView.removeChildView(page.view);
      } catch {
        // A view already out of the tree.
      }
    }
    if (frame.selected === page) frame.selected = undefined;
    if (frame.behind === page) frame.behind = undefined;
    return next;
  }

  /** The frame a tab left: `next` selected, or the frame gone with its last tab. */
  function leave(frame, next) {
    if (frame.tabs.length === 0) {
      if (!frame.window.isDestroyed()) frame.window.destroy();
      return;
    }
    // Left with one tab, the window shows its strip as the app last chose (AppKit's rule).
    if (frame.tabs.length === 1) frame.showsStrip = tabBar.shows();
    const chosen = frame.tabs.find((one) => one.id === next);
    if (chosen !== undefined) select(chosen);
    else refresh(frame);
    counted(frame);
  }

  /**
   * `page` carried into `frame` at strip position `index` (its end when none), selected there: its
   * view goes from one window's tree into the other's, and nothing is reloaded. The frame it left
   * selects its neighbour, or goes when it held only this tab. The tab tells the workspace its
   * place changed, as a window moved would.
   *
   * @upstream-differs AppKit's own tab moves, which upstream leaves to it
   */
  function moveTab(page, frame, index) {
    if (page.destroyed || frame.window.isDestroyed() || busy(page)) return;
    const from = page.frame;
    if (from === frame) {
      reorder(page, index ?? frame.tabs.length - 1);
      return;
    }
    const next = takeOut(page);
    page.frame = frame;
    const at =
      index === undefined ? frame.tabs.length : Math.max(0, Math.min(index, frame.tabs.length));
    frame.tabs.splice(at, 0, page);
    leave(from, next);
    select(page);
    counted(frame);
    page.emit("move");
    page.emit("resize");
  }

  /** `page` to strip position `index` in its own frame. */
  function reorder(page, index) {
    const frame = page.frame;
    const from = frame.tabs.indexOf(page);
    if (from < 0) return;
    const to = Math.max(0, Math.min(index, frame.tabs.length - 1));
    if (from === to) return false;
    frame.tabs.splice(from, 1);
    frame.tabs.splice(to, 0, page);
    refresh(frame);
    // The strip order is what the workspace writes.
    page.emit("move");
    return true;
  }

  /**
   * Window ▸ Move Tab to New Window: the tab in a frame of its own, cascaded off the one it was in,
   * and in front. A frame of one tab is that already.
   *
   * @upstream-differs AppKit's `moveTabToNewWindow:`, which upstream's menu takes from the system
   */
  function moveToNewWindow(page) {
    if (page.destroyed || page.frame.tabs.length < 2) return;
    if (busy(page) || held(page.frame)) return;
    const frame = newFrame(ownSized(page, cascade(page.frame.window.getBounds())));
    moveTab(page, frame);
    focusPage(page);
  }

  /**
   * `bounds` for a window a tab is taken out into: a tab of the app's own takes the size its window
   * last had of its own, or its first one, rather than the dumps' window's — its top left corner
   * kept, within its display.
   *
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.giveOwnSize
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabToolbar.detached
   */
  function ownSized(page, bounds) {
    const size = page.own === undefined ? undefined : ownSize?.read(page.own);
    if (size === undefined || !(size.width > 0 && size.height > 0)) return bounds;
    let { x, y } = bounds;
    let { width, height } = size;
    const room = workAreaAt?.({ x, y });
    if (room !== undefined) {
      width = Math.min(width, room.width);
      height = Math.min(height, room.height);
      x = Math.min(Math.max(x, room.x), room.x + room.width - width);
      y = Math.min(Math.max(y, room.y), room.y + room.height - height);
    }
    return { x, y, width, height };
  }

  /**
   * Window ▸ Merge All Windows: every frame's tabs into `page`'s frame, after its own, frame by
   * frame in the order they were made, each keeping its strip order; `page` stays selected.
   *
   * @upstream-differs AppKit's `mergeAllWindows:`, which upstream's menu takes from the system
   */
  function mergeAll(page) {
    // A frame closing, or waiting its turn to, gathers nothing: what it took would close with it.
    if (page.destroyed || held(page.frame) || closingFrame(page.frame)) return;
    const into = page.frame;
    for (const frame of [...frames]) {
      // A frame closing, or one with a tab asking about its work, is left as it is: its question
      // and the dialogs over it stay where the reader is answering them.
      if (frame === into || closingFrame(frame) || frame.tabs.some(busy) || held(frame)) continue;
      for (const one of [...frame.tabs]) moveTab(one, into);
    }
    focusPage(page);
  }

  /**
   * The frame whose strip lies under the screen point `point`, other than `except`: of several,
   * the one last in front, whose strip is the one the reader sees there.
   */
  function stripUnder(point, except) {
    let found;
    for (const frame of frames) {
      if (frame === except || !open(frame)) continue;
      const window = frame.window;
      if (!window.isVisible() || window.isMinimized()) continue;
      const content = window.getContentBounds();
      // A window whose strip is hidden takes a tab over its toolbar, where its strip would be,
      // as AppKit's takes one over its title bar.
      const top = stripShown(frame) ? (frame.stripY ?? 0) : 0;
      const bottom = (frame.stripY ?? 0) + stripOf(frame);
      const inside =
        point.x >= content.x &&
        point.x < content.x + content.width &&
        point.y >= content.y + top &&
        point.y < content.y + bottom;
      if (inside && (found === undefined || frame.frontAt > found.frontAt)) found = frame;
    }
    return found;
  }

  /** Whether a tab may be carried into `frame`: not closing, not held by a dialog, still there. */
  function open(frame) {
    return !frame.window.isDestroyed() && !closingFrame(frame) && !held(frame);
  }

  /**
   * A tab dragged out of its strip and let go (T4): onto another window's strip it joins that
   * window where the pointer is; anywhere else it opens a window of its own under the pointer, the
   * strip where the pointer is. A window of one tab let go anywhere but on another strip stays as
   * it is. The point is the system's cursor where it can be read, in the same coordinates as the
   * windows' bounds; the strip's own `given` only stands in for it.
   *
   * @upstream-differs AppKit's tab dragging, which upstream leaves to it; the window does not
   *   follow the pointer while the tab is out (Design/DESKTOP_TABS.md)
   */
  async function dropTab(page, given) {
    const shown = ghost;
    if (page.destroyed || busy(page) || held(page.frame)) {
      if (ghost === shown) dropGhost();
      return false;
    }
    const point = cursor?.() ?? given;
    const from = page.frame;
    const into = stripUnder(point, from);
    if (ghost === shown) dropGhost(into);
    if (into !== undefined) {
      // Where the tab's picture is, by its middle, not where the pointer holds it.
      const middle = shown === undefined ? point.x : point.x - shown.grab.x + shown.width / 2;
      const index = await stripIndexAt(into, middle - into.window.getContentBounds().x);
      // Anything may have happened while the strip answered.
      if (page.destroyed || busy(page) || page.frame === into || held(page.frame) || !open(into)) {
        // The room it made given back: no tab comes to fill it.
        incoming(into, undefined);
        return false;
      }
      moveTab(page, into, index);
      focusPage(page);
      return true;
    }
    if (from.tabs.length < 2) return false;
    const frame = newFrame(
      ownSized(
        page,
        tornOffFrame(from.window, point, workAreaAt?.(point), stripOf(from), from.stripY ?? 0)
      )
    );
    moveTab(page, frame);
    focusPage(page);
    return true;
  }

  /** The place in `frame`'s strip for a tab let go at `x` across it; its end when it cannot say. */
  async function stripIndexAt(frame, x) {
    try {
      const asked = frame.strip.webContents.executeJavaScript(
        `window.stripIndexAt?.(${Number(x)})`
      );
      // A strip still loading or hung does not keep the tab waiting.
      const late = new Promise((resolve) => setTimeout(resolve, STRIP_ANSWER_MS));
      const index = await Promise.race([asked, late]);
      return Number.isInteger(index) ? index : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The picture of a tab dragged off its strip: a small window of its own that follows the
   * system's cursor, over every window and beyond them, until the tab is let go.
   */
  let ghost;

  function isRect(rect) {
    return (
      rect !== null &&
      typeof rect === "object" &&
      ["x", "y", "width", "height"].every((key) => Number.isFinite(rect[key])) &&
      rect.width > 0 &&
      rect.height > 0
    );
  }

  /** The picture drawn as the strip draws the tab: its title on the theme's tab colour. */
  function ghostPage(page, width, height, margin = 0) {
    const colors = colorsFor(page) ?? {};
    const tab = colors.tab ?? "#f6f6f7";
    const text = colors.text ?? "#1b1b1f";
    const border = colors.border ?? "#d6d6da";
    const title = (page?.webContents.getTitle() || "ByteRipper").replace(
      /[&<>"]/g,
      (one) => `&#${one.charCodeAt(0)};`
    );
    return (
      // The shadow is the picture's own, in the margin round the tab: a transparent window has
      // none from Windows, and one from the system would differ between the two.
      `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:${margin}px;overflow:hidden;` +
      "background:transparent;font:12px system-ui,'Segoe UI',sans-serif\">" +
      `<div style="box-sizing:border-box;width:${width}px;height:${height}px;padding:0 12px;` +
      `display:flex;align-items:center;background:${tab};color:${text};` +
      `border:1px solid ${border};border-radius:8px;` +
      "box-shadow:0 3px 10px rgb(0 0 0 / 0.28),0 1px 3px rgb(0 0 0 / 0.18);" +
      'white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' +
      `<span style="overflow:hidden;text-overflow:ellipsis">${title}</span></div>`
    );
  }

  /**
   * The one window the picture is drawn in, made the first time a tab comes off its strip and
   * kept hidden between drags, so a press and a pull along the strip costs no window.
   */
  let ghostWindow;

  function ghostWindowNow() {
    if (ghostWindow === undefined || ghostWindow.isDestroyed()) {
      ghostWindow = new BrowserWindow({
        width: 200,
        height: 30,
        frame: false,
        transparent: true,
        resizable: false,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        alwaysOnTop: true,
        show: false,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          javascript: false,
          // Loaded and drawn while hidden, so it is there the moment the tab comes off: a hidden
          // window is otherwise slowed down, and Windows showed it late or empty.
          backgroundThrottling: false,
          paintWhenInitiallyHidden: true,
        },
      });
      ghostWindow.setIgnoreMouseEvents(true);
    }
    return ghostWindow;
  }

  /** A tab of `frame` taken hold of on its strip: what its picture will need, nothing shown yet. */
  function liftGhost(frame, id, rect, grab) {
    dropGhost();
    if (cursor === undefined || !isRect(rect)) return;
    const page = frame.tabs.find((one) => one.id === id) ?? frame.selected;
    ghost = {
      frame,
      page,
      zoom: frame.strip.webContents.getZoomFactor?.() ?? 1,
      grab: { x: grab?.x ?? 0, y: grab?.y ?? 0 },
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    // Drawn now, so the picture is ready the moment the tab is lifted off the strip's line.
    loadGhost(ghost);
  }

  function loadGhost(mine) {
    const window = ghostWindowNow();
    window.setBounds({
      x: 0,
      y: 0,
      width: mine.width + 2 * GHOST_MARGIN,
      height: mine.height + 2 * GHOST_MARGIN,
    });
    // Drawn at the strip's zoom, as the tab it is a picture of: its size in the picture's pixels.
    window.webContents?.setZoomFactor?.(mine.zoom ?? 1);
    const html = ghostPage(
      mine.page,
      mine.width / (mine.zoom ?? 1),
      mine.height / (mine.zoom ?? 1),
      GHOST_MARGIN / (mine.zoom ?? 1)
    );
    mine.loaded = window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).then(
      () => true,
      () => false
    );
  }

  /** The tab off its strip, or back on it: the picture shown following the cursor, or hidden. */
  function showGhost(shown) {
    const mine = ghost;
    if (mine === undefined) return;
    mine.shown = shown;
    if (!shown) {
      incoming(mine.over, undefined);
      mine.over = undefined;
      clearInterval(mine.timer);
      mine.timer = undefined;
      hideGhostWindow();
      return;
    }
    const window = ghostWindowNow();
    if (mine.loaded === undefined) loadGhost(mine);
    void mine.loaded.then((loaded) => {
      if (!loaded || ghost !== mine || !mine.shown || window.isDestroyed()) return;
      follow();
      window.setOpacity?.(1);
      window.showInactive();
      // A frame drawn now, not when the compositor next gets to a window that was hidden.
      window.webContents?.invalidate?.();
      if (mine.timer === undefined) mine.timer = setInterval(follow, 16);
      // The strip hides its own tab now, not before: the tab is never nowhere.
      if (!mine.frame.strip.webContents.isDestroyed()) {
        mine.frame.strip.webContents.send("strip:floating");
      }
    });
    function follow() {
      if (ghost !== mine || window.isDestroyed()) return;
      const point = cursor();
      window.setPosition(
        Math.round(point.x - mine.grab.x - GHOST_MARGIN),
        Math.round(point.y - mine.grab.y - GHOST_MARGIN)
      );
      // The strip it is over makes room where it would go in; told again only when that moves.
      const over = stripUnder(point, mine.frame);
      if (over !== mine.over) {
        incoming(mine.over, undefined);
        mine.over = over;
        mine.at = undefined;
      }
      if (over === undefined) return;
      // By the picture's middle, so the tab it covers more than half of is the one to step aside.
      const x = Math.round(
        point.x - mine.grab.x + mine.width / 2 - over.window.getContentBounds().x
      );
      if (x === mine.at) return;
      mine.at = x;
      incoming(over, { x, width: mine.width });
    }
  }

  /** Tells `frame`'s strip a tab from elsewhere is over it at `at`, or no longer is. */
  function incoming(frame, at) {
    if (frame === undefined || frame.strip.webContents.isDestroyed()) return;
    frame.strip.webContents.send("strip:incoming", at ?? null);
  }

  /**
   * The drag is over: the picture hidden and its timer stopped. `into`, the strip the tab is let
   * go on, keeps the room it made until the tab is drawn in it.
   */
  function dropGhost(into) {
    const mine = ghost;
    if (mine === undefined) return;
    ghost = undefined;
    if (mine.over !== into) incoming(mine.over, undefined);
    clearInterval(mine.timer);
    hideGhostWindow();
  }

  /**
   * The picture's window out of sight at once: made see-through before it is hidden, since a
   * system that animates a window's going would leave it over the tab already in its place.
   */
  function hideGhostWindow() {
    if (ghostWindow === undefined || ghostWindow.isDestroyed()) return;
    ghostWindow.setOpacity?.(0);
    // Off every display too: Windows may ignore the opacity of a see-through window.
    ghostWindow.setPosition(-32000, -32000);
    ghostWindow.hide();
  }

  /**
   * `frame`'s drag ends without the strip saying so — the frame closing, its strip reloaded or
   * gone, the app left for another: the strip back to its height, the picture away, the strip
   * told to put its tabs back.
   */
  function endLift(frame) {
    if (ghost?.frame === frame) dropGhost();
    if (frame.lifted !== true) return;
    frame.lifted = false;
    frame.liftY = undefined;
    layout(frame);
    if (!frame.strip.webContents.isDestroyed()) frame.strip.webContents.send("strip:cancel");
  }

  /** Whether `frame`'s selected tab has a dialog up, which holds the strip and the tab commands. */
  function held(frame) {
    return frame.selected?.modal === true;
  }

  /**
   * The tab's page has a dialog up, or the last one went: while it is up the strip, the tab keys
   * and the tab commands of its window do nothing, so the dialog is modal to the window.
   */
  function setModal(page, up) {
    if (page.destroyed) return;
    page.modal = up === true;
    // A dialog up mid-drag ends the drag: the lifted strip would cover the dialog.
    if (page.modal && page.frame.selected === page) endLift(page.frame);
    if (page.frame.selected !== page) return;
    refresh(page.frame);
    tellBar(page.frame);
  }

  /** The strip's request from `event`, for its own frame's tab `id`, unless a dialog holds it. */
  function stripTab(event, id) {
    const frame = strips.get(event.sender);
    if (frame === undefined || held(frame)) return undefined;
    return id === undefined ? frame : frame.tabs.find((one) => one.id === id);
  }

  /** A tab whose page is answering whether it may close, and so not to be carried anywhere. */
  function busy(page) {
    return page.closing !== undefined;
  }

  /**
   * The closes asked for, one after another: whether a frame's close is the quit is decided at
   * its turn, not when it was asked for. Two frames closed together would otherwise each count
   * the other's dumps as staying, and the last of them go without the quit that keeps the session.
   */
  let closings = Promise.resolve();

  /** `run` at its turn in the queue of closes; `failed` what a close that threw answers. */
  function inTurn(run, failed) {
    const turn = closings.then(run).catch(() => failed);
    closings = turn;
    return turn;
  }

  function closeFrame(frame) {
    // A close asked for again while one waits or asks — a second ✕ — is that close.
    if (frame.queued !== undefined) return frame.queued;
    const queued = inTurn(() => closeFrameNow(frame), undefined);
    frame.queued = queued;
    void queued.finally(() => {
      if (frame.queued === queued) frame.queued = undefined;
    });
    return queued;
  }

  /** A tab's own close, at its turn: the app may take it as the quit (its "close" listeners). */
  async function closeTab(page) {
    if (page.destroyed) return true;
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    page.emit("close", event);
    if (event.defaultPrevented) {
      // Kept for the quit (windows.cjs): the next close waits for its questions.
      if (event.quit !== undefined) await event.quit;
      return false;
    }
    return closeAsking(page);
  }

  /** A frame closing, or waiting its turn to: nothing is carried into it. */
  function closingFrame(frame) {
    return frame.closing === true || frame.queued !== undefined;
  }

  /**
   * Close Window and the frame's ✕: its tabs close one after another, each asking about its own
   * work; one whose reader stays keeps the frame open with it. The last frame quits instead, as the
   * last window did, and quitting keeps it with the rest. Another frame holding a tab — a dump's,
   * or only an app tab (the annotations, the agent, the CPUID lookup, the analysis server) — keeps
   * the app running: the tabs of this one close, its dumps' among them, and the app tab stays.
   *
   * @upstream ByteRipperApp/Window/AppTabWindow.swift#AppTabWindow.shouldClose
   * @upstream ByteRipperApp/Window/MainViewController.swift#MainViewController.quitsInsteadOfClosing
   */
  async function closeFrameNow(frame) {
    // Gone already, or closed with the frame before it.
    if (!frames.has(frame) || frame.window.isDestroyed()) return;
    const others = [...frames].some((one) => one !== frame && one.tabs.length > 0);
    if (!others) {
      // The next close waits for the quit's questions: a reader staying leaves the app as it was.
      await quit();
      return;
    }
    frame.closing = true;
    try {
      await closeTabsOf(frame);
    } finally {
      frame.closing = false;
    }
  }

  async function closeTabsOf(frame) {
    for (const page of [...frame.tabs]) {
      // A tab carried to another window while an earlier one asked is no longer this frame's.
      if (page.destroyed || page.frame !== frame) continue;
      select(page);
      if (!(await closeAsking(page))) return;
    }
  }

  // `spring`: brought forward under a drag held over its tab, the drag going on into it.
  ipcMain.on("strip:select", (event, id, spring) => {
    const page = stripTab(event, id);
    if (page === undefined) return;
    if (spring === true) select(page, true);
    else focusPage(page);
  });
  ipcMain.on("strip:close", (event, id) => {
    const page = stripTab(event, id);
    if (page !== undefined) void page.close();
  });
  ipcMain.on("strip:move", (event, id, index) => {
    const page = stripTab(event, id);
    const moved = page !== undefined && Number.isInteger(index) && reorder(page, index);
    // Not moved: the strip is told so, and puts the tab back where it was.
    const frame = strips.get(event.sender);
    if (!moved && frame !== undefined) refresh(frame);
  });
  ipcMain.on("strip:drop", (event, id, x, y) => {
    const page = stripTab(event, id);
    const frame = strips.get(event.sender);
    const dropped =
      page !== undefined && Number.isFinite(x) && Number.isFinite(y)
        ? dropTab(page, { x, y })
        : Promise.resolve(false);
    // Kept hidden on its strip until it lands; not carried anywhere, it is drawn back there.
    // A drop that failed half way carried nothing either: the tab is drawn back all the same.
    void dropped
      .catch(() => false)
      .then((moved) => {
        if (!moved && frame !== undefined) refresh(frame);
      });
  });
  ipcMain.on("strip:lift", (event, up, id, rect, grab) => {
    const frame = strips.get(event.sender);
    if (frame === undefined || frame.window.isDestroyed()) return;
    frame.lifted = up === true;
    frame.liftY = frame.lifted ? frame.stripY : undefined;
    layout(frame);
    if (frame.lifted) liftGhost(frame, id, rect, grab);
    else if (ghost?.frame === frame) dropGhost();
  });
  ipcMain.on("strip:out", (event, out) => {
    const frame = strips.get(event.sender);
    if (frame === undefined) return;
    if (ghost?.frame === frame) showGhost(out === true);
    // The picture is gone now: the strip shows its tab again (`onLanded`).
    if (out !== true && !frame.strip.webContents.isDestroyed()) {
      frame.strip.webContents.send("strip:landed");
    }
  });
  // The strip says how tall its page draws it: every frame laid out to that.
  // A menu of the title bar chosen (T7).
  ipcMain.on("strip:run", (event, path) => {
    const frame = heads.get(event.sender);
    if (frame !== undefined && !held(frame)) runMenu(frame, path);
  });
  // The title bar's menu let go of the keyboard: the page has it again.
  ipcMain.on("strip:unfocus", (event) => {
    const frame = heads.get(event.sender);
    if (frame !== undefined) keyboardToPage(frame);
  });
  // A menu dropped down from the title bar, or folded: the strip's view over the window, or back.
  ipcMain.on("strip:cover", (event, cover) => {
    const frame = heads.get(event.sender);
    if (frame === undefined || frame.window.isDestroyed()) return;
    frame.covered = cover === true;
    layout(frame);
  });
  // The colours the strip draws the title bar in, for the system's window buttons over it.
  ipcMain.on("strip:overlay", (event, colors) => {
    const frame = heads.get(event.sender);
    if (frame === undefined || !titled || frame.window.isDestroyed()) return;
    const color = typeof colors?.color === "string" ? colors.color : undefined;
    const symbol = typeof colors?.symbol === "string" ? colors.symbol : undefined;
    if (color === undefined || symbol === undefined) return;
    if (!COLOR.test(color) || !COLOR.test(symbol)) return;
    frame.window.setTitleBarOverlay?.({ color, symbolColor: symbol, height: titleHeight });
  });
  ipcMain.on("strip:menu", (event, id) => {
    const page = stripTab(event, id);
    if (page === undefined || page.frame.strip.webContents.isDestroyed()) return;
    // Drawn by the strip itself, as the app draws its own menus: one look for every menu.
    const item = (command, label, enabled = true) => ({
      command,
      label,
      enabled,
      visible: true,
    });
    const line = { type: "separator", visible: true };
    page.frame.strip.webContents.send("strip:tabmenu", id, [
      item("new", words.newTab),
      line,
      item("move", words.moveTab, page.frame.tabs.length > 1),
      item("merge", words.mergeAll, [...frames].filter((one) => one.tabs.length > 0).length > 1),
      line,
      item("close", words.closeTab),
    ]);
    keyboardTo(page.frame, page.frame.strip.webContents);
  });
  // A command of a tab's menu chosen.
  ipcMain.on("strip:tabcommand", (event, id, command) => {
    const page = stripTab(event, id);
    if (page === undefined) return;
    if (command === "new") newTab(page);
    else if (command === "move") moveToNewWindow(page);
    else if (command === "merge") mergeAll(page);
    else if (command === "close") void page.close();
  });
  // An item of the window's menu, from the title bar's icon.
  ipcMain.on("strip:windowcommand", (event, command) => {
    const frame = heads.get(event.sender);
    if (frame === undefined || frame.window.isDestroyed()) return;
    const window = frame.window;
    if (command === "restore") window.unmaximize();
    else if (command === "minimize") window.minimize();
    else if (command === "maximize") window.maximize();
    else if (command === "close") window.close();
  });
  // A tab's menu open on the strip, or folded: the strip's view down over the window, or back.
  ipcMain.on("strip:spread", (event, spread) => {
    const frame = strips.get(event.sender);
    if (frame === undefined || frame.window.isDestroyed()) return;
    frame.spread = spread === true;
    layout(frame);
    if (!frame.spread) keyboardToPage(frame);
  });
  // The window's toolbar (T8): a control's command, run in the selected tab as a user gesture — a
  // click in the page itself would be one — and the keyboard back in the page.
  ipcMain.on("bar:run", (event, command, arg) => {
    const frame = bars.get(event.sender);
    const page = frame?.selected;
    if (page === undefined || page.destroyed || page.webContents.isDestroyed()) return;
    // A tab that has not said its toolbar is shown another's, inert: nothing of it is its own.
    if (page.toolbarState === undefined) return;
    if (typeof command !== "string" || !TOOLBAR_COMMAND.test(command)) return;
    if (arg !== undefined && (typeof arg !== "string" || arg.length > 200)) return;
    if (held(frame)) return;
    keyboardToPage(frame);
    void page.webContents
      .executeJavaScript(
        `window.__byteripperToolbarCommand?.(${JSON.stringify(command)}, ${JSON.stringify(arg)})`,
        true
      )
      .catch(() => undefined);
  });
  // How tall the toolbar is, in its CSS pixels: the strip and the page lie under it.
  // The toolbar's page listening at last: the state it was sent before then never reached it —
  // a frame made for a tab that already had its toolbar is told before its page has drawn.
  ipcMain.on("bar:ready", (event) => {
    const frame = bars.get(event.sender);
    if (frame === undefined) return;
    tellBar(frame);
    // A toolbar loaded again has lost the shadow it was drawing too.
    shadowsSent.delete(event.sender);
    sendShadow(frame);
  });
  // A list dropped from the toolbar, or folded: its view over the window, or back; the page has
  // the keyboard again once it folds.
  ipcMain.on("bar:cover", (event, cover) => {
    const frame = bars.get(event.sender);
    if (frame === undefined || frame.window.isDestroyed()) return;
    frame.barCovered = cover === true;
    layout(frame);
    if (!frame.barCovered) keyboardToPage(frame);
  });
  // The strip's `+`: a tab beside the one shown in its own window.
  // @upstream ByteRipperApp/App/MainWindowController.swift#MainWindowController.newWindowForTab
  ipcMain.on("strip:new", (event) => {
    const frame = stripTab(event);
    if (frame?.selected !== undefined) newTab(frame.selected);
  });

  return {
    newFrame,
    attach,
    setModal,
    /** Whether a dialog in `page`'s window holds its tabs. */
    held: (page) => page !== undefined && !page.destroyed && held(page.frame),
    /** The tab's page says which colours its theme draws the strip in. */
    /**
     * What the tab's toolbar shows, from its page (T8): the frame's toolbar draws the selected
     * tab's. Only a plain object crosses; the toolbar's page reads it as data.
     */
    setToolbarState(page, state) {
      if (page.destroyed || state === null || typeof state !== "object") return;
      const connected = page.toolbarState?.agent?.connected === true;
      page.toolbarState = state;
      if (page.frame.selected === page) tellBar(page.frame);
      if (page.own === "agent" && connected !== (state.agent?.connected === true)) {
        refresh(page.frame);
      }
    },
    /**
     * The app's zoom, for every strip: its tabs drawn at the page's size. The strip says its new
     * height itself (`strip:height`), in the window's pixels.
     */
    setZoom(level) {
      if (!Number.isFinite(level)) return;
      zoomLevel = level;
      for (const frame of frames) {
        if (!frame.strip.webContents.isDestroyed()) frame.strip.webContents.setZoomLevel?.(level);
        // The toolbar at the page's size too; its height in the window's pixels follows.
        if (frame.bar !== undefined && !frame.bar.webContents.isDestroyed()) {
          frame.bar.webContents.setZoomLevel?.(level);
        }
        refresh(frame);
        layout(frame);
      }
    },
    /** The app's words for the strip and a tab's menu, in the language it is set to. */
    setWords(given) {
      words = given;
      for (const frame of frames) refresh(frame);
    },
    setColors(page, given) {
      const colors = stripColors(given);
      if (colors === undefined || page.destroyed) return;
      page.colors = colors;
      const dark = isDarkTheme(colors);
      const first = said.get(dark) === undefined;
      said.set(dark, colors);
      lastSaid = colors;
      // The first word of a theme is every window's, whose own pages may not have heard of it yet.
      for (const frame of first ? frames : [page.frame]) {
        if (!first && frame.selected !== page) continue;
        refresh(frame);
        paintGround(frame);
      }
    },
    /** The theme changed: every window in it at once, whichever of its pages have heard. */
    themeChanged() {
      for (const frame of frames) {
        refresh(frame);
        paintGround(frame);
      }
    },
    /**
     * Where the panel raised in `page` stands, in `page`'s own pixels, or nothing when none is up:
     * the strip, the title bar and the toolbar carry its shadow on over themselves while `page` is
     * the one selected, so the panel lies over the whole window and no edge is drawn where the page
     * meets them.
     */
    setShadow(page, given) {
      if (page.destroyed || page.webContents.isDestroyed()) return;
      const zoom = page.webContents.getZoomFactor?.() ?? 1;
      const edges = panelShadow(given);
      const shadow =
        edges === undefined
          ? undefined
          : { left: edges.left * zoom, right: edges.right * zoom, top: edges.top * zoom };
      const before = page.shadow;
      if (JSON.stringify(before) === JSON.stringify(shadow)) return;
      page.shadow = shadow;
      if (page.frame?.selected === page) sendShadow(page.frame);
    },
    stayed,
    /** Whether the tab of `contents` was asked already: its page is not asked again. */
    agreed: (contents) => pages.get(contents)?.agreed === true,
    /** The tab whose page is `contents`, or nothing. */
    pageOf: (contents) => pages.get(contents),
    /** The frame of the page `page`, as the `BrowserWindow` a dialog goes over. */
    windowOf: (page) => page?.frame?.window,
    /** Closes the frame `page` is in, as its ✕ would. */
    closeFrameOf: (page) => {
      if (page?.frame !== undefined && !page.frame.window.isDestroyed()) page.frame.window.close();
    },
    frames: () => [...frames],
    moveTab,
    moveToNewWindow,
    mergeAll,
    dropTab,
    /** Whether Move Tab to New Window and Merge All Windows have anything to do for `page`. */
    canMove: (page) => page !== undefined && !page.destroyed && page.frame.tabs.length > 1,
    canMerge: () => [...frames].filter((one) => one.tabs.length > 0).length > 1,
    toggleTabBar,
    /**
     * View ▸ Show Tab Bar as `page`'s window stands: whether its strip is shown, and whether the
     * item can be chosen — only in a window of one tab, as AppKit greys it with more.
     */
    tabBarOf: (page) =>
      page === undefined || page.destroyed
        ? undefined
        : { shown: stripShown(page.frame), enabled: page.frame.tabs.length === 1 },
    /** What the strip's `+` and the app's quit call, given once the windows are registered. */
    connect: (handlers) => {
      newTab = handlers.newTab;
      quit = handlers.quit;
      if (handlers.mayClose !== undefined) mayClose = handlers.mayClose;
      ownSize = handlers.ownSize;
      if (handlers.tabsChanged !== undefined) tabsChanged = handlers.tabsChanged;
    },
  };
}
/** The farthest a panel's shadow is taken to stand from the strip, in the window's pixels. */
const SHADOW_REACH = 100000;

/**
 * A raised panel's edges in `given` — `left`, `right` and `top`, in the window's pixels from the
 * top left of the tab's page — or nothing when there is no panel up or `given` is not one.
 */
function panelShadow(given) {
  if (given === null || typeof given !== "object") return undefined;
  const edges = {};
  for (const name of ["left", "right", "top"]) {
    const value = given[name];
    if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > SHADOW_REACH) {
      return undefined;
    }
    edges[name] = Math.round(value);
  }
  return edges.right > edges.left ? edges : undefined;
}

module.exports = {
  makeFrames,
  memoryTabBar,
  stripColors,
  panelShadow,
  frameLayout,
  selectedAfterClosing,
  cycled,
  tabStep,
  tornOffFrame,
  STRIP_HEIGHT,
  TOOLBAR_HEIGHT,
};
