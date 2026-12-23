// The copy of the workspace a launch's restore reads, kept in `Before restore/` beside the
// structure (`Windows.json`): what a person — or a fix — looks at when the restore went wrong.
// Each window's record is its page's, so each window hands its own over before it restores it, and
// says afterwards whether everything in it opened.
const fs = require("node:fs");
const path = require("node:path");

/** @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.beforeRestoreFolder */
const FOLDER = "Before restore";
/**
 * A restore that did not open everything left its copy: the next one does not write over it until a
 * restore opens everything.
 *
 * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.failedRestoreMark
 */
const MARK = "Restore did not open everything";

/** A window's workspace id, as a page makes one: nothing that could leave the folder. */
const isWorkspaceId = (id) => typeof id === "string" && /^[A-Za-z0-9-]{1,100}$/.test(id);

/**
 * The copies of one launch, beside the structure in `workspaceFolder`.
 *
 * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder
 * @upstream-differs one copy per window, each window's record being its page's, and the structure
 *   beside them; the mark is the launch's, as upstream's is its one restore's
 */
function restoreCopies(workspaceFolder, structureName = "Windows.json") {
  const folder = path.join(workspaceFolder, FOLDER);
  const mark = path.join(folder, MARK);
  const copyOf = (id) => path.join(folder, `${id}.json`);
  /** Whether this launch has decided about the copies yet, and what. */
  let keepsFailed;
  /** Whether a window of this launch did not open everything. */
  let failed = false;
  /** The windows of this launch that asked for a copy, and those whose restore opened everything. */
  const asked = new Set();
  const succeeded = new Set();

  /** The launch's first copy: the one there is kept if a restore left it, else replaced whole. */
  const begin = () => {
    if (keepsFailed !== undefined) return;
    keepsFailed = fs.existsSync(mark);
    if (keepsFailed) return;
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    const structure = path.join(workspaceFolder, structureName);
    if (fs.existsSync(structure)) fs.copyFileSync(structure, path.join(folder, structureName));
  };

  return {
    folder,
    /**
     * Copies the window `id`'s workspace into the folder, unless the copy there is of a restore
     * that did not open everything. Answers where the window's copy is, when there is one.
     *
     * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.copyBeforeRestore
     * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.copyBeforeRestoreURL
     */
    copy(id, workspace) {
      if (!isWorkspaceId(id)) return undefined;
      asked.add(id);
      try {
        begin();
        if (!keepsFailed) fs.writeFileSync(copyOf(id), JSON.stringify(workspace, null, 2));
      } catch {
        // A copy that cannot be made leaves the restore as it was without it.
      }
      return fs.existsSync(copyOf(id)) ? copyOf(id) : undefined;
    },
    /**
     * Says how the window `id`'s restore went: a copy of one that did not open everything is kept
     * until a launch opens everything.
     *
     * @upstream Packages/Workspace/Sources/Workspace/WorkspaceFolder.swift#WorkspaceFolder.noteRestore
     */
    noted(id, openedEverything) {
      if (!isWorkspaceId(id)) return;
      try {
        if (openedEverything) {
          // Only once every window this launch copied has opened everything.
          succeeded.add(id);
          if (!failed && [...asked].every((one) => succeeded.has(one))) {
            fs.rmSync(mark, { force: true });
          }
          return;
        }
        failed = true;
        if (fs.existsSync(copyOf(id))) fs.writeFileSync(mark, "");
      } catch {
        // Nothing to say it with: the next launch copies again.
      }
    },
  };
}

module.exports = { restoreCopies, FOLDER, MARK };
