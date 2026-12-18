# Splitting the module map

> Status: **done** (2026-12-18; planned the same day, the owner's decision).
> The map is `Skills/port-from-byteripper/reference/module-map/`, read and
> edited through `scripts/module_map.py`; `scripts/split_module_map.py` is the
> migration. See "Merging a branch that still has the old file" below.

## Why

`Skills/port-from-byteripper/reference/module-map.json` is one file of about
1.1 MB: 86 modules, about 4,900 `unported` entries, 98 `notApplicable`
prefixes. The scripts read it whole, which costs nothing. What costs is a model
working on it:

- **Long lines.** A module's `note` is one JSON string. Nine lines are longer
  than 2,000 characters; the longest, `Packages/CodeAnalysis`' note, is about
  9.5 KB, then `ByteRipperApp/Pane/Code` (4.7 KB), `Modules/FITTool` (3.6 KB),
  `Modules/MEATool` (3.1 KB), `Modules/UEFITool` (3.0 KB). Any `grep` whose
  word falls in such a note prints all of it.
- **Hand edits.** Claiming a file, adding an `unported` entry or removing a
  `later —` entry means finding a neighbouring line in a megabyte file and
  editing around it, one round trip per change.
- **Merges.** Every port branch edits the one file, often the same module's
  block.

A database was considered and rejected: a binary file in git has no readable
diff, cannot be reviewed, and does not merge between branches — the port
branches and `main` edit the map in parallel and rely on git merging text.
The map stays text, in smaller pieces, with a small tool in front of it.

## The new layout

```
Skills/port-from-byteripper/reference/
  module-map/
    _map.json              # version, comment, the module order
    notApplicable.json     # the notApplicable list, as today
    modules/
      <slug>.json          # one module: swift, web, status, note, files, unported
```

- **One file per module.** `<slug>` is the module's `swift` prefix with `/`
  replaced by `__` (e.g. `Packages__CodeAnalysis.json`,
  `ByteRipperApp__Pane__Code.json`) — reversible, no collisions, sorts by
  prefix. The file holds the module object exactly as today's array element.
- **`_map.json`** keeps `version` (raised to 2), `comment`, and `modules`: the
  slugs in today's array order, since classification is by longest prefix and
  the order is part of what a reader sees (keep it even if no script depends on
  it; check `port_report.classify`).
- **`note` becomes a list of paragraphs** — `"note": ["…", "…"]` — split where
  the text already moves to a new topic (most long notes are "Ported as of
  stage N: …" paragraphs run together). A reader joins them with a blank line.
  Short notes become a one-element list, so the type is uniform. Do the same
  for `notApplicable[].why` only if any is long (today none is over a few
  hundred characters — leave them strings).
- **Formatting stays canonical**: `json.dumps(value, indent=2,
  ensure_ascii=False) + "\n"`, which is what the file uses today (checked:
  round-trips byte for byte). Key order within a module stays `swift, web,
  status, note, files, unported`; `unported` keys keep their current order
  (do not sort — diffs would explode).

## The tool in front of it

`Skills/port-from-byteripper/scripts/module_map.py`, stdlib only, the one
place that reads and writes the layout. Everything else imports it.

Library (for the other scripts):

- `load_map() -> dict` — assembles today's shape (`version`, `comment`,
  `notApplicable`, `modules` with `note` joined back to one string where a
  caller expects a string — or update the callers to take a list; pick one and
  say so in the code).
- `save_module(module)`, `save_not_applicable(list)` — write one file
  canonically.

Command line (for a model or a person — short answers, never the whole map):

| Command | Does |
|---|---|
| `where <upstream-path>` | the module a path classifies into (or the `notApplicable` prefix that removes it), its `web` and `status` |
| `show <module> [--note]` | the module's fields; the note only with `--note` |
| `unported get <key>` | one entry's reason |
| `unported grep <text>` | the keys (and reasons, cut to one line) matching |
| `unported add <key> <reason>` | adds to the module the key classifies into; refuses a key already claimed in `files` or present |
| `unported remove <key>…` | removes entries (e.g. a ported `later —`) |
| `claim <upstream-file> <web-file>…` | adds to the module's `files`; removes `unported` entries the claim makes stale |
| `status <module> planned\|in-progress\|ported` | sets it |
| `note <module> add <paragraph>` / `note <module> set <n> <paragraph>` | edits the note by paragraph |
| `later <gap>` | lists the `later —` entries naming a gap (`G138`), one line each |
| `check` | loads everything, validates: every slug in `_map.json` has a file and vice versa; each file's `swift` matches its slug; no key in two modules; canonical formatting |

Output is plain lines, one item per line, so `grep`/`wc` compose with it.

## Steps

1. **Branch from `main`** after the code-analysis port branch
   (`code-analysis-client`) is merged, or at least at a moment no port branch
   is open — the split rewrites the whole file, and a branch that edited the
   old file will not merge onto the new layout cleanly. If a port branch is
   still open, do the split and give that branch a one-line rebase recipe:
   run the migration script on its own copy of the old file.
2. **Write `module_map.py`** (library + CLI) and a migration
   `split_module_map.py` that reads today's `module-map.json` and writes the
   new layout. The migration is deterministic, so it can be re-run on any
   branch's old file.
3. **Split the notes into paragraphs.** Mechanically where the text has
   markers ("Ported as of stage …", "Stage 2d (G136):", "Taken in part…");
   by hand for the five longest notes. Do not reword — a paragraph split, not
   an edit.
4. **Move the readers to the library**: `port_report.py` (`MAP_PATH`,
   `load_map`), `check_anchors.py` (imports `load_map` from `port_report`),
   `unported_summary.py` (its own `MAP` constant), `private_audit.py`
   (`ca.load_map()`). Grep `Skills/` for `module-map` and `json.load` to be
   sure nothing else reads it.
5. **Prove nothing changed**: run `port_report.py`, `unported_summary.py` and
   `check_anchors.py` (about 9 minutes; run it in the background) before and
   after, on the same upstream commit, and diff the outputs — they must be
   identical. Also `load_map()` of the new layout must equal
   `json.load(old_file)` apart from `note` (compare notes after joining).
6. **Delete `module-map.json`** in the same change (no two sources of truth).
7. **Update the words that name the file**: `CLAUDE.md` ("Relationship to
   ByteRipper" — "Keep the module map current"), `Skills/port-from-byteripper/
   SKILL.md` (sections "The map", "Anchors", and the "Unmapped paths" advice:
   tell a model to use `module_map.py` rather than editing JSON by hand),
   `Design/GAPS.md` (line 6), `Design/IMPLEMENTATION_PLAN.md` (lines ~7 and
   ~511), `Design/ANALYSIS.md` (~438), `Design/ME_REGION_IN_UEFI_TREE.md`
   (~155, ~180). Old `PORT_WINDOW_*.md` records stay as they are — history.
8. **`npm run check`** (nothing in `src/` should change) and commit.

## Merging a branch that still has the old file

A branch that edited `module-map.json` before the split does not merge onto the
layout as text. Bring it up to the split first, then regenerate the layout from
its own copy and take the generated files:

```bash
SPLIT=$(git log origin/main --diff-filter=D --format=%H -1 -- Skills/port-from-byteripper/reference/module-map.json)
git merge "$SPLIT^"     # main up to the split: the old file merges as text, as before
git merge origin/main   # conflict: module-map.json deleted there, modified here
python3 Skills/port-from-byteripper/scripts/split_module_map.py Skills/port-from-byteripper/reference/module-map.json
git rm Skills/port-from-byteripper/reference/module-map.json
git add Skills/port-from-byteripper/reference/module-map
python3 Skills/port-from-byteripper/scripts/module_map.py check
git diff origin/main -- Skills/port-from-byteripper/reference/module-map   # the branch's own map changes
```

Any conflict inside `reference/module-map/` is resolved by taking the generated
files. Edits `main` made to the layout after the split show in the last diff as
reverts; make them again with `module_map.py`. The recipe is in `SKILL.md` too.

## What the migration decided

- **Notes are joined back with one space.** Every split is at a sentence
  boundary of what was a single-line string, so `load_map()` hands the readers
  that string byte for byte (`module_map.NOTE_JOINER`), and the reports read as
  before; `show --note` prints the paragraphs. The five longest notes are split
  by hand at their topics (`BY_HAND` in the migration); the rest before the
  stage markers, and a paragraph still over 1,000 characters packed into whole
  sentences of up to about 800.
- **An `unported` key held by two modules is kept where it took effect.** The
  old file had 19 such keys (`ByteRipperApp/Tools` and `Modules/MEATool`
  repeating `ByteRipperTests` entries, and the like). Every reader merges the
  modules' entries in order, so the later module's entry was the one that
  counted; the earlier is dropped, and `module_map.py check` now refuses a key
  in two modules.

## Done when

- The map lives under `reference/module-map/`, one file per module, notes as
  paragraph lists; `module-map.json` is gone.
- `module_map.py check` passes; the three report scripts produce output
  identical to before on the same upstream commit.
- `SKILL.md` tells a model to query and edit through `module_map.py`, and the
  common tasks of a port (claim a file, add or remove an `unported` entry, list
  a gap's `later` entries, find where a path classifies) are each one command
  with a short answer.
- No file in the layout has a line over ~1,000 characters except an
  `unported` reason that genuinely needs it.
