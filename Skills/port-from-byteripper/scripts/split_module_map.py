#!/usr/bin/env python3
"""Write the module map's layout from an old single-file module-map.json.

The map was one file, reference/module-map.json, until 2026-12-18
(Design/MODULE_MAP_SPLIT.md). This turns such a file into the layout
module_map.py reads — reference/module-map/ — replacing whatever layout is
there. It is deterministic, so a branch that still edits the old file can run
it on its own copy after merging main and take the files it writes:

    python3 Skills/port-from-byteripper/scripts/split_module_map.py \\
        Skills/port-from-byteripper/reference/module-map.json

What it changes on the way, and nothing else:

- `version` becomes 2 and the comment gains the lines naming the layout;
- a module's `note` becomes a list of paragraphs, split at sentence boundaries
  — never reworded: the paragraphs joined with one space are the old string;
- an `unported` key held by two modules is kept only where it took effect.
  Every reader merges the modules' entries in the map's order, so the later
  module's entry is the one that counted; the earlier one is dropped and
  printed.

Standard library only, by the repository's skill rules.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import module_map  # noqa: E402

LAYOUT_COMMENT = [
    "Layout: this file holds the modules' order (slugs: the swift prefix with",
    "`/` as `__`); modules/<slug>.json holds one module, its note a list of",
    "paragraphs; notApplicable.json the prefixes. Read and edit it through",
    "scripts/module_map.py, which also checks it.",
]

# A sentence ends at . ! or ? followed by one space and a capital, a backtick
# or an opening quote. Splitting only there keeps the split reversible.
SENTENCE = re.compile(r"(?<=[.!?]) (?=[A-Z`“\"])")

# A sentence opening one of these starts a new paragraph: the notes record the
# port's stages this way ("Ported as of stage 1c: …", "Stage 2d (G136): …").
MARKER = re.compile(r"(?:Ported (?:as of|for|at|in) |Stage \w+[ :(]|Taken in part|Since #)")

# A paragraph longer than this is cut again at sentence boundaries, packing
# whole sentences up to TARGET: no line of the layout should be much over a
# thousand characters. A single sentence longer than that stays whole.
LIMIT = 1000
TARGET = 800

# The five longest notes, split by hand where the text turns to a new topic:
# the opening words of each paragraph after the first. If a note no longer
# holds one of them at a sentence boundary, it is split mechanically instead.
BY_HAND = {
    "Modules/FITTool": [
        "The panel, src/tools/fit/fitTool.tsx,",
        "A microcode row opens a level by itself",
        "The CPUID table is no resource",
        "The dump outlines the tables",
        "Which zone the outline is on",
        "FITAddMicrocodeViewController is",
        "The row in focus and the zone",
    ],
    "Modules/MEATool": [
        "MEASummary, MEACurator",
        "Three of the tree's row groups",
        "The Summary's blocks",
        "Two upstream text slips",
        "The tree dresses its rows",
    ],
    "Modules/UEFITool": [
        "The panel follows UEFIToolViewController's",
        "UEFITreeDisplay and UEFINodeDetail",
        "The tree dresses its rows",
        "Column widths are fixed",
        "Every value the detail shows",
    ],
    "Packages/ByteRipperCore": [
        "Ported as of M5:",
        "Since #33",
        "Ported as of M7:",
        "Ported for M11:",
        "ContentSnapshot and TemporaryFileStore",
        "MatchSet moved to",
    ],
    "Packages/MEFirmware": [
        "Huffman.dat is fetched",
        "Module offsets in CodePartition",
        "FileTable.dat is across whole",
    ],
}


def pack(sentences: list[str]) -> list[str]:
    """Whole sentences packed into paragraphs of up to TARGET characters."""
    paragraphs: list[list[str]] = [[]]
    size = 0
    for sentence in sentences:
        if paragraphs[-1] and size + 1 + len(sentence) > TARGET:
            paragraphs.append([])
            size = 0
        size += len(sentence) + (1 if paragraphs[-1] else 0)
        paragraphs[-1].append(sentence)
    return [" ".join(p) for p in paragraphs]


def split_mechanically(sentences: list[str]) -> list[str]:
    groups: list[list[str]] = [[]]
    for sentence in sentences:
        if groups[-1] and MARKER.match(sentence):
            groups.append([])
        groups[-1].append(sentence)
    paragraphs: list[str] = []
    for group in groups:
        text = " ".join(group)
        paragraphs.extend(pack(group) if len(text) > LIMIT else [text])
    return paragraphs


def split_by_hand(sentences: list[str], openings: list[str]) -> list[str] | None:
    starts = []
    for opening in openings:
        found = [i for i, s in enumerate(sentences) if s.startswith(opening)
                 and i > (starts[-1] if starts else 0)]
        if not found:
            return None
        starts.append(found[0])
    bounds = [0, *starts, len(sentences)]
    return [" ".join(sentences[a:b]) for a, b in zip(bounds, bounds[1:])]


def split_note(swift: str, note: str) -> tuple[list[str], str]:
    sentences = SENTENCE.split(note)
    how = "mechanical"
    paragraphs = None
    if swift in BY_HAND:
        paragraphs = split_by_hand(sentences, BY_HAND[swift])
        if paragraphs is None:
            how = "mechanical (the hand split no longer fits)"
        else:
            how = "by hand"
    if paragraphs is None:
        paragraphs = split_mechanically(sentences)
    if module_map.NOTE_JOINER.join(paragraphs) != note:
        raise AssertionError(f"{swift}: the split does not join back to the note")
    return paragraphs, how


def drop_shadowed(modules: list[dict]) -> list[tuple[str, str, str]]:
    """Remove `unported` keys a later module also holds; return what went."""
    last: dict[str, int] = {}
    for position, module in enumerate(modules):
        for key in module.get("unported") or {}:
            last[key] = position
    dropped = []
    for position, module in enumerate(modules):
        unported = module.get("unported")
        if not unported:
            continue
        for key in [k for k in unported if last[k] != position]:
            del unported[key]
            dropped.append((key, module["swift"], modules[last[key]]["swift"]))
    return dropped


def split(old: dict, root: Path) -> None:
    modules = old["modules"]
    for module in modules:
        if "__" in module["swift"]:
            raise SystemExit(f"error: {module['swift']} holds `__` and cannot be slugged")
    if len({m["swift"] for m in modules}) != len(modules):
        raise SystemExit("error: two modules share a swift prefix")

    dropped = drop_shadowed(modules)
    hand_misses = []
    for module in modules:
        if isinstance(module.get("note"), str):
            module["note"], how = split_note(module["swift"], module["note"])
            if how.startswith("mechanical (") :
                hand_misses.append(module["swift"])
        elif module.get("note") is None and "note" in module:
            raise SystemExit(f"error: {module['swift']}: note is null")

    modules_dir = root / module_map.MODULES_NAME
    if modules_dir.exists():
        shutil.rmtree(modules_dir)
    for module in modules:
        module_map.save_module(module, root)
    module_map.save_not_applicable(old["notApplicable"], root)
    module_map.save_index({
        "version": module_map.VERSION,
        "comment": [*old["comment"], *LAYOUT_COMMENT],
        "modules": [module_map.slug(m["swift"]) for m in modules],
    }, root)

    paragraphs = sum(len(m.get("note") or []) for m in modules)
    print(f"wrote {root}: {len(modules)} modules, {paragraphs} note paragraphs, "
          f"{len(old['notApplicable'])} not-applicable prefixes")
    for key, shadowed, kept in dropped:
        print(f"dropped shadowed {key} from {shadowed} (kept in {kept})")
    for swift in hand_misses:
        print(f"warning: {swift}'s hand split no longer fits its note; split mechanically")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("old", type=Path, help="an old single-file module-map.json")
    parser.add_argument("--out", type=Path, default=module_map.MAP_DIR,
                        help="where to write the layout (default: reference/module-map)")
    args = parser.parse_args()
    old = json.loads(args.old.read_text(encoding="utf-8"))
    if old.get("version") != 1:
        raise SystemExit(f"error: {args.old} is version {old.get('version')!r}; "
                         "only the single-file version 1 is split")
    split(old, args.out)


if __name__ == "__main__":
    main()
