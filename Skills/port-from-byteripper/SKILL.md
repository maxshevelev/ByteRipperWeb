---
name: port-from-byteripper
description: Find what changed in the macOS ByteRipper repository since this project was last brought level with it, and work out what of it belongs in the web edition. Use when asked to sync with ByteRipper, port upstream changes, check what is new upstream, or update the port baseline.
---

# Porting changes from ByteRipper

ByteRipper (macOS, Swift) is the reference implementation; this repository is
its web edition. Upstream keeps moving, and this skill is how the movement gets
here without anyone re-reading a year of commits.

The rule this skill follows: **it reports and proposes; it never rewrites code
on its own.** A run produces a report and, after you act on it, a diff to
review — the same rule ByteRipper's own skills follow.

## What you need

A ByteRipper clone the script can read. It looks in this order:

1. `--repo <path>`
2. `$BYTERIPPER_REPO`
3. `../ByteRipper` beside this repository

The clone must contain the baseline commit recorded in `PORT_STATE.json`.

## Before a run: both repositories level with `origin/main`

A report is only as true as the two checkouts it compares. Before running it,
bring both up to date with their `origin/main`, and stop if either cannot be:

```bash
git fetch origin && git pull --ff-only origin main
git -C ../ByteRipper fetch origin && git -C ../ByteRipper pull --ff-only origin main
```

(`$BYTERIPPER_REPO` in place of `../ByteRipper` where the clone is elsewhere.)
Then check that each is on `main` with nothing ahead, behind or uncommitted —
`git status -sb` reads `## main...origin/main` and nothing under it. Each
checkout fails in its own way:

- **This repository behind:** the port lands on stale code, and a baseline
  someone else already moved gets moved again.
- **Upstream behind:** commits are missed, and the baseline is set short of what
  is really there.
- **Upstream on another branch, or with local commits:** the report covers work
  that is not upstream's yet.

A pull that will not fast-forward, a branch other than `main`, or local changes
in either checkout are the user's to settle: say which, and do not port until it
is settled. Upstream can also move while a port is under way. The anchor check
prints the head it read; if that is not the head the report started from,
report the new commits too, and set the baseline to the head you actually ported.

## Running it

```bash
python3 Skills/port-from-byteripper/scripts/port_report.py
```

That prints a Markdown report: the upstream commits since the baseline, grouped
by Swift module and mapped onto the files of this repository, plus two lists
that matter as much as the first — paths that are deliberately **not
applicable**, and paths that are **unmapped** and therefore a decision nobody
has taken yet.

`--json` gives the same thing machine-readably. `--head <ref>` compares against
something other than upstream `HEAD`.

## Working through a report

For each module the report names:

1. **Read the upstream diff.** `git -C ../ByteRipper show <sha> -- <path>`. The
   commit message is usually the design rationale; ByteRipper's commits are
   written to be read.
2. **Decide what the change actually is.** Three kinds turn up, and they are
   treated differently:
   - *Behaviour* — a bug fix in a parser, a corrected checksum rule, a changed
     navigation semantic. **This ports.** It is the reason the skill exists.
   - *AppKit* — a drawing change, a view-controller reshuffle, a layout fix.
     Read it for the intent, port the intent, ignore the mechanism. A canvas
     renderer does not take an `NSView` patch.
   - *Platform* — sandbox, entitlements, signing, file-type registration, tabs
     and window management. Not applicable; if the path is not already covered
     by `notApplicable` in the map, add it there with a reason.
3. **Port it, with upstream's logic exactly** (below). The idiom is this
   repository's — TypeScript that reads like the TypeScript around it, not Swift
   transliterated — and the mechanism is upstream's.
4. **Port the tests with it.** Upstream's unit tests are the cheapest possible
   verification that a port is faithful; a ported parser with upstream's test
   cases behind it is a ported parser you can trust.

### The logic is upstream's, exactly

A port repeats upstream's logic in full: the same data, kept under the same
keys, worked out by the same steps, under the same conditions, in one place
where upstream has one place. Getting the same answer another way, out of
something the web already has, is not a port — it agrees on the cases somebody
thought of and fails on the rest.

- **Read the whole mechanism first**: where the data is made, what it is keyed
  by, when it is dropped, and everything that reads it — not only the function
  the diff touched.
- **Port what it stands on.** When the web lacks the structure upstream's code
  uses, port that structure first rather than working around its absence.
- **`@upstream-differs` is for what the platform forces** — a worker where
  upstream has an actor, an asynchronous read, a browser without the API — or
  for a decision of the owner's. It says what is lost by differing, not only
  what is different. It is not a licence for a shortcut.
- **A slip upstream is reported upstream**, not quietly corrected or quietly
  copied: say so to the user, and mark what the web does meanwhile.

The case this rule comes from: upstream keeps wrong checksums by node id. The
web looked them up by offset in the parse's diagnostics, and marked it
`@upstream-differs`. Offsets inside a compressed section count from the start of
its buffer, so one wrong checksum in the file put an error on unrelated drivers
in an LZMA volume (fixed in `8d8fef55`).

Handle the two lists at the end of the report:

- **Unmapped paths** — map each one with `scripts/module_map.py`: `module add
  <prefix> <web-path>…` for a module with the web files it corresponds to, or
  `na add <prefix> <why>` for a prefix with no web counterpart. Leaving it unmapped means it resurfaces every run, which is the
  intended pressure.
- **Not applicable** — skim it once. It is there so that a genuinely relevant
  change cannot hide behind a rule written months ago.

## Recording the new baseline

Only after the work is done and reviewed:

```bash
python3 Skills/port-from-byteripper/scripts/port_report.py --set-base <sha>
```

The web edition's version is upstream's release at the baseline, plus a build
number of its own (`0.9-1`). Whenever the baseline moves, bring the package files
to it too, and check the number it prints:

```bash
python3 Skills/release/scripts/release.py version
```

That is the whole of the version's bookkeeping: when upstream's release number
has moved, the build number starts again at 1.

`--set-base` itself rewrites `PORT_STATE.json` and nothing else. Do not advance the baseline
past commits you decided not to port without saying so — put the reason in the
commit message that moves it, so the next reader knows the gap was a decision
rather than an oversight.

## The map

`reference/module-map/` is the map from upstream paths to this repository's
files, and it doubles as the honest picture of how far the port has got: every
module carries a `status` of `planned`, `in-progress` or `ported`. Keep it
current as part of doing the work, not as a chore afterwards — a stale map makes
every future run lie.

It is one small JSON file per module (`modules/<slug>.json`, the slug being the
module's `swift` prefix with `/` as `__`), with `_map.json` holding the modules'
order and `notApplicable.json` the prefixes the report skips. A module's `note`
is a list of paragraphs. **Query and edit it through `scripts/module_map.py`,
not by hand** — it answers in short lines, one item per line, and writes every
file in the canonical form the check expects. The common tasks of a port, each
one command (`module_map.py` is `python3 Skills/port-from-byteripper/scripts/module_map.py`):

```bash
module_map.py where ByteRipperApp/Hex/HexView.swift # its module, web, status, whether claimed
module_map.py show Modules/FITTool --note           # a module's fields; --files, --unported
module_map.py claim <upstream-file> <web-file>…     # ported whole: add it to the module's files
module_map.py unclaim <upstream-file> <web-file>…   # its port moved: take the web file off
module_map.py unported add '<path>#<pattern>' 'later — …' # left out on purpose, with the reason
module_map.py unported remove '<path>#<pattern>'…   # ported after all, or the reason went
module_map.py unported get '<path>#<pattern>'       # one entry's reason
module_map.py unported grep <text>                  # entries whose key or reason holds it
module_map.py later G138                            # the `later —` entries naming a gap
module_map.py status <module> ported                # planned | in-progress | ported
module_map.py note <module> add '<paragraph>'       # a new paragraph; `set <n>` replaces one
module_map.py module add <swift-prefix> <web-path>… # map an unmapped prefix
module_map.py na add <prefix> '<why>'               # or declare it not applicable
module_map.py check                                 # the layout is whole and canonical
```

The other scripts read the map through the same file (`module_map.load_map()`),
so a hand edit that breaks the layout breaks them too; run `check` after one.

### Merging a branch that still has `module-map.json`

The map was one file, `reference/module-map.json`, until 2026-12-18. A branch
that edited it does not merge onto the layout as text; regenerate the layout
from the branch's own copy instead:

```bash
SPLIT=$(git log origin/main --diff-filter=D --format=%H -1 -- Skills/port-from-byteripper/reference/module-map.json)
git merge "$SPLIT^"     # main up to the split: the old file merges as text, as before
git merge origin/main   # conflict: module-map.json deleted there, modified here
python3 Skills/port-from-byteripper/scripts/split_module_map.py Skills/port-from-byteripper/reference/module-map.json
git rm Skills/port-from-byteripper/reference/module-map.json
git add Skills/port-from-byteripper/reference/module-map
python3 Skills/port-from-byteripper/scripts/module_map.py check
git diff origin/main -- Skills/port-from-byteripper/reference/module-map   # the branch's own map changes, and nothing else
```

Any conflict inside `reference/module-map/` is resolved by taking the generated
files. If `main` has edited the layout since the split, those edits show in the
last diff as reverts: make them again with `module_map.py`.

## Anchors

ByteRipper is the master, and the web edition follows its behaviour *and* its
code structure: a type upstream is a module or a component here, a method is a
function, a test is a test. That is what makes a symbol-level check possible,
and the anchors are how the check knows which is which.

- **`@upstream <path>#<Type.member>`** — on every ported declaration: a function,
  a constant, a component, a store field, a test (as a `//` line above its
  `it`). The path is from the ByteRipper root; the symbol is the declaration's
  name qualified by its enclosing types — `ToolController.activate`,
  `ToolPanelView`, `ToolSessionTests.testNoneEndsTheSession`. Overloads share
  one name. One web declaration may carry several anchors.
- **`@upstream-differs <why>`** — on the line after an anchor, when the port
  deliberately does not do what upstream does. The why is the decision: what
  forces it, and what is lost by it ("The logic is upstream's, exactly").
- **`@web-only <why>`** — on code with no upstream counterpart at all.
- **`unported`** in a module of the map —
  `"<path>#<pattern>": "<why>"` for upstream declarations left out on purpose,
  added with `module_map.py unported add`.
  Patterns are shell-style (`ToolPanelView.dragging*`). Start the reason with
  `later —` for work not done yet and `n/a —` for what the browser takes away,
  so the two do not blur.

`Design/GAPS.md` is the human view of those entries: the gaps grouped into rows
to prioritise, and what the web edition does not support. A `later —` or `n/a —`
entry added, or one closed, changes a row there in the same change.
`scripts/unported_summary.py` prints the entries grouped by reason, with counts
and upstream files, which is how the tables are checked against the map:

```bash
python3 Skills/port-from-byteripper/scripts/unported_summary.py --later --no-tests
```

A module's `files` names the upstream files it ports whole; only those are
checked for gaps. A file the web takes a few methods from (a view controller of
thousands of lines) is anchored where it is used and reported as *anchored, not
claimed*.

Run the check after porting and before recording a baseline:

```bash
python3 Skills/port-from-byteripper/scripts/check_anchors.py            # report
python3 Skills/port-from-byteripper/scripts/check_anchors.py --all-mapped  # + files with no anchors yet
python3 Skills/port-from-byteripper/scripts/check_anchors.py --strict   # fail on gaps and drift too
```

It reports broken anchors (the upstream declaration is gone), stale `unported`
entries, **contradictions** — `unported` entries naming what the web code
anchors, so one declaration is claimed both ported and left out — **drift** —
anchored declarations whose lines changed upstream since the baseline, with the
web code to re-read — gaps in claimed files, and every deliberate difference.
Broken anchors, stale entries and contradictions fail the run. A contradiction
is settled at the anchor: when the port is real the entry goes, and what the
entry said about how the web differs becomes an `@upstream-differs` beside the
anchor. Drift
clears when the baseline moves past it, which is why the baseline moves only
after the drifted code has been re-read.

The check does not ask for upstream's `private` declarations to be anchored — a
port folds most of them into the code it anchors — so behaviour that lives only
in a private function can go missing unseen. `scripts/private_audit.py` is the
audit for that: the private declarations in claimed files that nothing anchors
or exempts, narrowed to names that appear nowhere in `src/` and are not AppKit
plumbing. Read each row against the web code; a real gap becomes a row in
`Design/GAPS.md` naming the private function, since it has no map entry.

```bash
python3 Skills/port-from-byteripper/scripts/private_audit.py              # the reading list
python3 Skills/port-from-byteripper/scripts/private_audit.py --path Hex/  # one area
```

`reference/` also holds the contract documents this project ports against.
`Design/ANALYSIS.md` in the repository root records which upstream features are
in scope at all, and a change to a feature marked *Dropped* there needs no port —
but if upstream's change makes that verdict look wrong, say so rather than
silently skipping it.
