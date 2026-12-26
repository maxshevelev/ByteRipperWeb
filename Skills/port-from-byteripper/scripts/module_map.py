#!/usr/bin/env python3
"""The module map: read it, query it, edit it — the one place that knows its layout.

The map says how a path in the ByteRipper (macOS) repository maps onto this
one. It lives under reference/module-map/ as small text files so a model can
read and edit one module at a time and git can merge two branches' edits:

    reference/module-map/
      _map.json            version, comment, the modules' order (slugs)
      notApplicable.json   prefixes removed from the report, with the reason
      modules/<slug>.json  one module: swift, web, status, note, files, unported

A slug is the module's `swift` prefix with `/` replaced by `__`. A module's
`note` is a list of paragraphs. Every file is written canonically:
json.dumps(value, indent=2, ensure_ascii=False) + "\\n".

As a library, for the other scripts: `load_map()` gives the whole map in the
shape the readers have always taken (see its docstring for the note);
`classify()` says where a path goes; `save_module()`, `save_not_applicable()`
and `save_index()` write one file each.

As a command, for a model or a person — short answers, one item per line:

    module_map.py where <upstream-path>
    module_map.py show <module> [--note] [--files] [--unported]
    module_map.py unported get <key>
    module_map.py unported grep <text>
    module_map.py unported add <key> <reason>
    module_map.py unported remove <key>...
    module_map.py claim <upstream-file> <web-file>...
    module_map.py unclaim <upstream-file> <web-file>...
    module_map.py status <module> planned|in-progress|ported
    module_map.py note <module> add <paragraph>
    module_map.py note <module> set <n> <paragraph>
    module_map.py later <gap>
    module_map.py module add <swift-prefix> <web-path>...
    module_map.py na add <prefix> <why>
    module_map.py check

<module> is a `swift` prefix (`Modules/FITTool`) or its slug.

Standard library only, by the repository's skill rules.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SKILL_DIR = Path(__file__).resolve().parent.parent
MAP_DIR = SKILL_DIR / "reference" / "module-map"
INDEX_NAME = "_map.json"
NOT_APPLICABLE_NAME = "notApplicable.json"
MODULES_NAME = "modules"
VERSION = 2

# The keys a module may hold, in the order a new one is written. A module read
# from disk keeps the order it has: reordering would make every diff noisy.
MODULE_KEYS = ("swift", "web", "status", "note", "files", "unported")
STATUSES = ("planned", "in-progress", "ported")

# The paragraphs of a note are joined back with one space. The split was made
# at sentence boundaries of what used to be a single-line string, so joining
# with a space gives that string back byte for byte, and every report reads
# as it did. A person reading the note sees the paragraphs (`show --note`).
NOTE_JOINER = " "


def fail(message: str) -> "NoReturn":  # type: ignore[name-defined]
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(1)


# MARK: - Files


def canonical(value) -> str:
    return json.dumps(value, indent=2, ensure_ascii=False) + "\n"


def slug(swift: str) -> str:
    return swift.replace("/", "__")


def unslug(name: str) -> str:
    return name.replace("__", "/")


def module_path(swift: str, root: Path = MAP_DIR) -> Path:
    return root / MODULES_NAME / f"{slug(swift)}.json"


def _read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _write(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(canonical(value), encoding="utf-8")


def load_layout(root: Path = MAP_DIR) -> dict:
    """The map as stored: notes are lists of paragraphs."""
    index = _read(root / INDEX_NAME)
    modules = [_read(module_path(unslug(name), root)) for name in index["modules"]]
    return {
        "version": index["version"],
        "comment": index["comment"],
        "notApplicable": _read(root / NOT_APPLICABLE_NAME),
        "modules": modules,
    }


def note_text(module: dict) -> str:
    """A module's note as one string (empty when it has none)."""
    note = module.get("note")
    if note is None:
        return ""
    if isinstance(note, str):
        return note
    return NOTE_JOINER.join(note)


def load_map(root: Path = MAP_DIR) -> dict:
    """The whole map in the shape the readers take: `version`, `comment`,
    `notApplicable`, `modules` in the map's order.

    The callers get a module's `note` as one string, joined from its paragraphs
    with NOTE_JOINER: the reports print it and put it in their JSON, and they
    read exactly as they did when the map was one file. Only this module and
    the command line see the paragraphs.
    """
    layout = load_layout(root)
    for module in layout["modules"]:
        if "note" in module:
            module["note"] = note_text(module)
    return layout


def save_module(module: dict, root: Path = MAP_DIR) -> None:
    """Write one module's file. Its `note` must already be a list of paragraphs."""
    if "note" in module and not isinstance(module["note"], list):
        raise TypeError("a module's note is saved as a list of paragraphs")
    _write(module_path(module["swift"], root), module)


def save_not_applicable(rules: list, root: Path = MAP_DIR) -> None:
    _write(root / NOT_APPLICABLE_NAME, rules)


def save_index(index: dict, root: Path = MAP_DIR) -> None:
    _write(root / INDEX_NAME, index)


def load_index(root: Path = MAP_DIR) -> dict:
    return _read(root / INDEX_NAME)


# MARK: - Questions


def classify(path: str, mapping: dict) -> tuple[str, dict | None]:
    """Return ('not-applicable'|'mapped'|'unmapped', entry).

    `notApplicable` is checked first; then the module with the longest `swift`
    prefix the path starts with.
    """
    for rule in mapping["notApplicable"]:
        if path.startswith(rule["prefix"]):
            return "not-applicable", rule

    best: dict | None = None
    for module in mapping["modules"]:
        prefix = module["swift"]
        if path == prefix or path.startswith(prefix.rstrip("/") + "/") or path.startswith(prefix):
            if best is None or len(module["swift"]) > len(best["swift"]):
                best = module
    if best is not None:
        return "mapped", best
    return "unmapped", None


def file_key_matches(module: dict, key: str, path: str) -> bool:
    """Whether a `files` key of the module names the upstream file `path`.

    A key is a path under the module's own prefix (`ToolController.swift`,
    `Sources/Find/FindContent.swift`) or a whole upstream path — the rule
    check_anchors.mapped_files resolves the keys by.
    """
    prefix = module["swift"].rstrip("/")
    return path == key or (path.startswith(prefix + "/") and path.endswith("/" + key))


def claimed_by(mapping: dict, path: str) -> list[tuple[dict, str]]:
    """Every (module, key) whose `files` names the upstream file `path`."""
    return [
        (module, key)
        for module in mapping["modules"]
        for key in module.get("files") or {}
        if file_key_matches(module, key, path)
    ]


def find_module(mapping: dict, name: str) -> dict:
    wanted = unslug(name[:-5] if name.endswith(".json") else name)
    for module in mapping["modules"]:
        if module["swift"] == wanted or module["swift"].rstrip("/") == wanted.rstrip("/"):
            return module
    fail(f"no module {name!r}; `module_map.py where <path>` finds one by path")


def unported_owner(mapping: dict, key: str) -> dict | None:
    for module in mapping["modules"]:
        if key in (module.get("unported") or {}):
            return module
    return None


def one_line(text: str, width: int = 120) -> str:
    text = " ".join(text.split())
    return text if len(text) <= width else text[: width - 1] + "…"


def web_text(value) -> str:
    if value is None:
        return "—"
    return ", ".join(value) if isinstance(value, list) else value


# MARK: - Validation


def check(root: Path = MAP_DIR) -> list[str]:
    problems: list[str] = []
    index_path = root / INDEX_NAME
    na_path = root / NOT_APPLICABLE_NAME
    modules_dir = root / MODULES_NAME
    for path in (index_path, na_path):
        if not path.exists():
            return [f"{path.relative_to(root)} is missing"]

    def canonical_file(path: Path):
        text = path.read_text(encoding="utf-8")
        try:
            value = json.loads(text)
        except json.JSONDecodeError as error:
            problems.append(f"{path.relative_to(root)}: not JSON ({error})")
            return None
        if canonical(value) != text:
            problems.append(f"{path.relative_to(root)}: not canonical "
                            "(json.dumps(indent=2, ensure_ascii=False) + newline)")
        return value

    index = canonical_file(index_path)
    rules = canonical_file(na_path)
    if index is None or rules is None:
        return problems
    if index.get("version") != VERSION:
        problems.append(f"{INDEX_NAME}: version is {index.get('version')!r}, expected {VERSION}")
    if set(index) != {"version", "comment", "modules"}:
        problems.append(f"{INDEX_NAME}: keys are {sorted(index)}")
    for rule in rules:
        if set(rule) != {"prefix", "why"}:
            problems.append(f"{NOT_APPLICABLE_NAME}: an entry has keys {sorted(rule)}")

    listed = index.get("modules", [])
    if len(set(listed)) != len(listed):
        problems.append(f"{INDEX_NAME}: a slug is listed twice")
    on_disk = {p.stem for p in modules_dir.glob("*.json")} if modules_dir.exists() else set()
    for name in listed:
        if name not in on_disk:
            problems.append(f"{INDEX_NAME} lists {name} but modules/{name}.json is missing")
    for name in sorted(on_disk - set(listed)):
        problems.append(f"modules/{name}.json is not listed in {INDEX_NAME}")

    owner: dict[str, str] = {}
    for name in listed:
        path = modules_dir / f"{name}.json"
        if not path.exists():
            continue
        module = canonical_file(path)
        if module is None:
            continue
        where = f"modules/{name}.json"
        if not isinstance(module, dict) or "swift" not in module:
            problems.append(f"{where}: not a module")
            continue
        if slug(module["swift"]) != name:
            problems.append(f"{where}: swift is {module['swift']!r}, its slug would be "
                            f"{slug(module['swift'])}")
        if "__" in module["swift"]:
            problems.append(f"{where}: a swift prefix with `__` cannot be slugged reversibly")
        extra = set(module) - set(MODULE_KEYS)
        if extra:
            problems.append(f"{where}: unknown keys {sorted(extra)}")
        note = module.get("note")
        if note is not None:
            if not isinstance(note, list) or not all(isinstance(p, str) for p in note):
                problems.append(f"{where}: note is not a list of paragraphs")
            elif any(not p or p != p.strip() or "\n" in p for p in note):
                problems.append(f"{where}: a note paragraph is empty, padded or spans lines")
        for key in module.get("unported") or {}:
            if key in owner:
                problems.append(f"unported {key} is in both {owner[key]} and {module['swift']}")
            else:
                owner[key] = module["swift"]
    return problems


# MARK: - Commands


def cmd_where(args) -> None:
    mapping = load_map()
    kind, entry = classify(args.path, mapping)
    if kind == "unmapped":
        print("unmapped — `module add` or `na add` decides it")
        return
    if kind == "not-applicable":
        print(f"not applicable: {entry['prefix']} — {entry['why']}")
        return
    print(f"module: {entry['swift']}")
    print(f"web: {web_text(entry.get('web'))}")
    print(f"status: {entry.get('status', 'planned')}")
    for module, key in claimed_by(mapping, args.path):
        print(f"claimed: {key} → {web_text(module['files'][key])}"
              + ("" if module is entry else f" (in {module['swift']})"))
    path_part = args.path
    count = sum(1 for module in mapping["modules"]
                for key in module.get("unported") or {} if key.split("#", 1)[0] == path_part)
    if count:
        print(f"unported: {count} entries for this file (unported grep {path_part}#)")


def cmd_show(args) -> None:
    layout = load_layout()
    module = find_module(layout, args.module)
    print(f"swift: {module['swift']}")
    print(f"web: {web_text(module.get('web'))}")
    print(f"status: {module.get('status', 'planned')}")
    note = module.get("note") or []
    files = module.get("files") or {}
    unported = module.get("unported") or {}
    print(f"note: {len(note)} paragraph(s)")
    print(f"files: {len(files)}")
    print(f"unported: {len(unported)}")
    if args.note:
        for number, paragraph in enumerate(note, 1):
            print(f"\n[{number}] {paragraph}")
    if args.files:
        print()
        for key, web in files.items():
            print(f"{key} → {web_text(web)}")
    if args.unported:
        print()
        for key, reason in unported.items():
            print(f"{key}  ·  {one_line(reason)}")


def cmd_unported(args) -> None:
    layout = load_layout()
    if args.action == "get":
        module = unported_owner(layout, args.key)
        if module is None:
            fail(f"no unported entry {args.key}")
        print(module["unported"][args.key])
        print(f"(in {module['swift']})")
    elif args.action == "grep":
        needle = args.text.lower()
        for module in layout["modules"]:
            for key, reason in (module.get("unported") or {}).items():
                if needle in key.lower() or needle in reason.lower():
                    print(f"{key}  ·  {one_line(reason)}")
    elif args.action == "add":
        key, reason = args.key, args.reason
        if "#" not in key:
            fail("an unported key is <upstream-path>#<pattern>")
        existing = unported_owner(layout, key)
        if existing is not None:
            fail(f"{key} is already in {existing['swift']}: {one_line(existing['unported'][key])}")
        path = key.split("#", 1)[0]
        symbol = key.split("#", 1)[1]
        if symbol == "*":
            claims = claimed_by(layout, path)
            if claims:
                fail(f"{path} is claimed in `files` of {claims[0][0]['swift']}; "
                     "a file ported whole cannot be left out whole")
        kind, module = classify(path, layout)
        if kind == "not-applicable":
            # A prefix not applicable to the report can still hold files the web anchors — tests
            # ported alongside the sources they test — and check_anchors asks every declaration of
            # an anchored file for an anchor or a reason. The reason goes to the module the path
            # would belong to without the rule, where the file's other entries are.
            rule = module
            kind, module = classify(path, {**layout, "notApplicable": []})
            if kind == "mapped":
                print(f"note: {path} is under the not-applicable prefix {rule['prefix']}; "
                      f"recorded in {module['swift']}", file=sys.stderr)
        if kind != "mapped":
            fail(f"{path} is {kind}; it belongs to no module")
        if not reason.startswith(("later —", "n/a —")):
            print("warning: a reason starts with `later —` or `n/a —`", file=sys.stderr)
        module.setdefault("unported", {})[key] = reason
        save_module(module)
        print(f"added to {module['swift']}")
    elif args.action == "remove":
        changed: dict[str, dict] = {}
        for key in args.keys:
            module = unported_owner(layout, key)
            if module is None:
                fail(f"no unported entry {key}")
            del module["unported"][key]
            changed[module["swift"]] = module
            print(f"removed {key} from {module['swift']}")
        for module in changed.values():
            save_module(module)


def cmd_claim(args) -> None:
    layout = load_layout()
    path = args.upstream
    kind, module = classify(path, layout)
    if kind != "mapped":
        fail(f"{path} is {kind}; it belongs to no module")
    files = module.setdefault("files", {})
    key = next((k for k in files if file_key_matches(module, k, path)), None)
    if key is None:
        prefix = module["swift"].rstrip("/")
        key = path[len(prefix) + 1:] if path.startswith(prefix + "/") else path
    held = files.get(key)
    web = [] if held is None else (list(held) if isinstance(held, list) else [held])
    for item in args.web:
        if item not in web:
            web.append(item)
    files[key] = web[0] if len(web) == 1 else web
    print(f"{module['swift']}: {key} → {web_text(files[key])}")
    # Claiming a file says it is ported whole: an entry leaving the whole file
    # out is now false. Entries for single declarations stay — they are what
    # explains the claimed file's gaps — and are listed for review.
    stale = path + "#*"
    owners = {}
    for other in layout["modules"]:
        unported = other.get("unported") or {}
        if stale in unported:
            del unported[stale]
            owners[other["swift"]] = other
            print(f"removed {stale} from {other['swift']}")
    save_module(module)
    for other in owners.values():
        if other is not module:
            save_module(other)
    kept = [k for other in layout["modules"] for k in other.get("unported") or {}
            if k.split("#", 1)[0] == path]
    if kept:
        print(f"kept {len(kept)} unported entries for this file (unported grep {path}#)")


def cmd_unclaim(args) -> None:
    """Takes web files off an upstream file's claim: a web file that no longer
    holds the port of it, its code having moved to another (which is claimed).
    The key goes when no web file is left on it."""
    layout = load_layout()
    path = args.upstream
    claims = claimed_by(layout, path)
    if not claims:
        fail(f"{path} is claimed by no module")
    module, key = claims[0]
    files = module["files"]
    held = files[key]
    web = list(held) if isinstance(held, list) else [held]
    missing = [item for item in args.web if item not in web]
    if missing:
        fail(f"{key} does not claim {', '.join(missing)}; it claims {web_text(held)}")
    web = [item for item in web if item not in args.web]
    if web:
        files[key] = web[0] if len(web) == 1 else web
        print(f"{module['swift']}: {key} → {web_text(files[key])}")
    else:
        del files[key]
        print(f"{module['swift']}: {key} claimed by no web file")
    save_module(module)


def cmd_status(args) -> None:
    layout = load_layout()
    module = find_module(layout, args.module)
    module["status"] = args.value
    save_module(module)
    print(f"{module['swift']}: {args.value}")


def cmd_note(args) -> None:
    layout = load_layout()
    module = find_module(layout, args.module)
    paragraph = " ".join(" ".join(args.paragraph).split())
    if not paragraph:
        fail("an empty paragraph")
    note = module.get("note")
    if args.action == "add":
        if note is None:
            # A module without a note gets one in its place among the keys.
            rebuilt = {}
            for key in MODULE_KEYS:
                if key == "note":
                    rebuilt["note"] = []
                if key in module:
                    rebuilt[key] = module[key]
            rebuilt.update({k: v for k, v in module.items() if k not in rebuilt})
            module.clear()
            module.update(rebuilt)
            note = module["note"]
        note.append(paragraph)
        print(f"{module['swift']}: paragraph {len(note)} added")
    else:
        if note is None or not 1 <= args.n <= len(note):
            fail(f"{module['swift']} has {len(note or [])} paragraph(s)")
        note[args.n - 1] = paragraph
        print(f"{module['swift']}: paragraph {args.n} set")
    save_module(module)


def cmd_later(args) -> None:
    gap = re.compile(rf"\b{re.escape(args.gap)}\b")
    for module in load_layout()["modules"]:
        for key, reason in (module.get("unported") or {}).items():
            if reason.startswith("later") and gap.search(reason):
                print(f"{key}  ·  {one_line(reason)}")


def cmd_module(args) -> None:
    layout = load_layout()
    swift = args.swift
    if "__" in swift:
        fail("a swift prefix with `__` cannot be slugged")
    if any(m["swift"] == swift for m in layout["modules"]):
        fail(f"{swift} is already a module")
    module = {"swift": swift, "web": args.web, "status": "planned"}
    save_module(module)
    index = load_index()
    index["modules"].append(slug(swift))
    save_index(index)
    print(f"added {swift} (planned); `note {swift} add …` says what it is")


def cmd_na(args) -> None:
    layout = load_layout()
    rules = layout["notApplicable"]
    if any(rule["prefix"] == args.prefix for rule in rules):
        fail(f"{args.prefix} is already not applicable")
    rules.append({"prefix": args.prefix, "why": args.why})
    save_not_applicable(rules)
    print(f"{args.prefix} is not applicable")


def cmd_check(_args) -> None:
    problems = check()
    for problem in problems:
        print(problem)
    if problems:
        raise SystemExit(1)
    layout = load_layout()
    entries = sum(len(m.get("unported") or {}) for m in layout["modules"])
    print(f"ok — {len(layout['modules'])} modules, {entries} unported entries, "
          f"{len(layout['notApplicable'])} not-applicable prefixes")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__.splitlines()[0],
        epilog="<module> is a swift prefix (Modules/FITTool) or its slug.")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("where", help="the module or not-applicable prefix a path classifies into")
    p.add_argument("path")
    p.set_defaults(run=cmd_where)

    p = sub.add_parser("show", help="a module's fields")
    p.add_argument("module")
    p.add_argument("--note", action="store_true", help="the note, numbered by paragraph")
    p.add_argument("--files", action="store_true", help="the files it claims")
    p.add_argument("--unported", action="store_true", help="its unported entries, one line each")
    p.set_defaults(run=cmd_show)

    p = sub.add_parser("unported", help="get, grep, add or remove unported entries")
    actions = p.add_subparsers(dest="action", required=True)
    a = actions.add_parser("get")
    a.add_argument("key")
    a = actions.add_parser("grep")
    a.add_argument("text")
    a = actions.add_parser("add")
    a.add_argument("key")
    a.add_argument("reason")
    a = actions.add_parser("remove")
    a.add_argument("keys", nargs="+")
    p.set_defaults(run=cmd_unported)

    p = sub.add_parser("claim", help="add an upstream file to its module's files")
    p.add_argument("upstream")
    p.add_argument("web", nargs="+")
    p.set_defaults(run=cmd_claim)

    p = sub.add_parser("unclaim", help="take web files off an upstream file's claim")
    p.add_argument("upstream")
    p.add_argument("web", nargs="+")
    p.set_defaults(run=cmd_unclaim)

    p = sub.add_parser("status", help="set a module's status")
    p.add_argument("module")
    p.add_argument("value", choices=STATUSES)
    p.set_defaults(run=cmd_status)

    p = sub.add_parser("note", help="add or replace a paragraph of a module's note")
    p.add_argument("module")
    actions = p.add_subparsers(dest="action", required=True)
    a = actions.add_parser("add")
    a.add_argument("paragraph", nargs="+")
    a = actions.add_parser("set")
    a.add_argument("n", type=int, help="the paragraph's number, from 1, as `show --note` numbers it")
    a.add_argument("paragraph", nargs="+")
    p.set_defaults(run=cmd_note)

    p = sub.add_parser("later", help="the `later —` entries naming a gap (G138)")
    p.add_argument("gap")
    p.set_defaults(run=cmd_later)

    p = sub.add_parser("module", help="add a module for an unmapped prefix")
    actions = p.add_subparsers(dest="action", required=True)
    a = actions.add_parser("add")
    a.add_argument("swift")
    a.add_argument("web", nargs="+")
    p.set_defaults(run=cmd_module)

    p = sub.add_parser("na", help="declare an upstream prefix not applicable")
    actions = p.add_subparsers(dest="action", required=True)
    a = actions.add_parser("add")
    a.add_argument("prefix")
    a.add_argument("why")
    p.set_defaults(run=cmd_na)

    p = sub.add_parser("check", help="validate the layout")
    p.set_defaults(run=cmd_check)

    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
