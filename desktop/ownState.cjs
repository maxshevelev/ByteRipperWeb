// What a tab of the app's own says of itself, for the workspace to keep with it (`own:state`), and
// the same read back from a record: the Annotations' cards selected (`cards`), the Analysis
// Server's Code panels (`codePanels`). Only what this build knows is taken, and only so much.

/** A record is no place for a page to put just anything: past this, the last word stands. */
const MOST_CARDS = 10_000;
const MOST_PANELS = 1000;
const MOST_PANELS_TEXT = 32 * 1024 * 1024;

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is a bookmark: its row, and the name it was given. */
const isMark = (value) =>
  isObject(value) &&
  Number.isSafeInteger(value.row) &&
  value.row >= 0 &&
  typeof value.name === "string";

/**
 * A Code panel of the catalogue's, or nothing for what is none: the module's SHA-256, its screen,
 * its marks and whether it was up — and no other field, so nothing of the server is written.
 *
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#CatalogPanelState
 */
function panelOf(value) {
  if (!isObject(value) || typeof value.module !== "string") return undefined;
  // In one spelling, by which a panel already open is known.
  const module = value.module.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(module)) return undefined;
  if (!isObject(value.code) || typeof value.code.manifest !== "string") return undefined;
  if (typeof value.code.showsC !== "boolean") return undefined;
  const marks = Array.isArray(value.bookmarks) ? value.bookmarks.filter(isMark) : [];
  return {
    module,
    code: value.code,
    bookmarks: marks.map(({ row, name }) => ({ row, name })),
    isRaised: value.isRaised === true,
  };
}

/**
 * What the workspace keeps of an app tab of `kind`, out of what its page said or a record holds
 * (`value`); undefined where there is nothing to take: another kind's state, or too much of it.
 *
 * @upstream Packages/Workspace/Sources/Workspace/Workspace.swift#AppTabState
 */
function ownStateOf(kind, value) {
  if (kind === "notes" && Array.isArray(value?.cards) && value.cards.length <= MOST_CARDS) {
    return {
      cards: value.cards.filter((one) => typeof one === "string" && one.length <= 200),
    };
  }
  if (kind !== "analysisServer" || !Array.isArray(value?.codePanels)) return undefined;
  if (value.codePanels.length > MOST_PANELS) return undefined;
  const codePanels = value.codePanels.map(panelOf).filter((one) => one !== undefined);
  return JSON.stringify(codePanels).length > MOST_PANELS_TEXT ? undefined : { codePanels };
}

/** `state` as an entry holds it: a tab with nothing chosen or open writes no field. */
function writtenOwnState(state) {
  return Object.fromEntries(Object.entries(state ?? {}).filter(([, list]) => list.length > 0));
}

module.exports = { ownStateOf, writtenOwnState };
