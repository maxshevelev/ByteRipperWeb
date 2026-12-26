#!/usr/bin/env python3
"""
help_editions.py — check the two-edition forms of the help book.

The book is one set of Markdown files, read in a browser and in the desktop
shell, and the two are not the same application. A page therefore carries two
inline forms that the rest of the help does not:

  [[key:find]]        a chord, resolved at read time to the reader's keyboard
  [[edition:…||…]]    a phrase that reads one way in the browser and another in
                      the shell: the first half is the browser, the second the
                      shell; with no "||" the phrase is the same for both.

A whole page can belong to one edition, too: `HELP_TOPIC_EDITIONS` in
`src/core/help/helpContents.ts` names it, and the other edition's book does not
hold it at all. A link to such a page from a file the other edition reads is a
link into nothing there, unless it sits in that page's own half of an edition
phrase — the half the other edition never shows.

This script is the mechanical check for that machinery, and it is the review
surface for the port cycle. When an upstream change touches a page, the manifest
is the list of the passages that read differently in the two editions — the
ones to re-check that the shell's half still says what the shell does.

Read-only, deterministic, stdlib only. Exit status is 1 when a problem is
reported; the manifest is informational and does not change the status.

The edition and chord logic mirrors `src/core/help/helpMarkup.ts`
(`applyEdition`, `editionClose`, `topLevelEditionBar`) and
`src/core/help/helpKeys.ts` (`HELP_KEY_SPELLINGS`) — the check and the parser
must say the same thing, so the check re-derives the closed chord set from
`helpKeys.ts` rather than carrying a copy.
"""

import argparse
import json
import re
import sys
from pathlib import Path

# The repository root is two levels up from this script.
ROOT = Path(__file__).resolve().parent.parent.parent.parent
CONTENT = ROOT / "src" / "core" / "help" / "content"
KEYS_TS = ROOT / "src" / "core" / "help" / "helpKeys.ts"
CONTENTS_TS = ROOT / "src" / "core" / "help" / "helpContents.ts"
IDS_TS = ROOT / "src" / "core" / "help" / "helpIds.ts"

EDITION_NAMES = {"browser": "the browser", "desktop": "the shell"}

EDITION = "[[edition:"
EDITION_LEN = len(EDITION)


def known_commands():
    """The closed set a page may name, read off the `HelpCommand` union.

    Parsed, not copied, so a chord added to the table is a chord a page may
    name on the same change, with nothing to keep in step by hand.
    """
    text = KEYS_TS.read_text(encoding="utf-8")
    match = re.search(r"export type HelpCommand =\s*(.*?);", text, re.DOTALL)
    if match is None:
        sys.exit("cannot find `export type HelpCommand` in %s" % KEYS_TS)
    return set(re.findall(r'"([A-Za-z0-9]+)"', match.group(1)))


def one_edition_pages():
    """The pages one edition alone reads, {page id: edition}, read off
    `HELP_TOPIC_EDITIONS` in `helpContents.ts` with each `[TOPIC.<name>]` key
    turned into its id through `helpIds.ts`. Parsed, not copied, like the chord
    set."""
    text = CONTENTS_TS.read_text(encoding="utf-8")
    match = re.search(r"export const HELP_TOPIC_EDITIONS\b[^=]*=\s*\{(.*?)\};", text, re.DOTALL)
    if match is None:
        sys.exit("cannot find `export const HELP_TOPIC_EDITIONS` in %s" % CONTENTS_TS)
    ids = dict(
        re.findall(r'^\s*(\w+):\s*topicId\("([^"]+)"\)', IDS_TS.read_text(encoding="utf-8"), re.MULTILINE)
    )
    body = re.sub(r"/\*.*?\*/|//[^\n]*", "", match.group(1), flags=re.DOTALL)
    pages = {}
    for entry in (part.strip() for part in body.split(",")):
        if entry == "":
            continue
        # Every entry is read or refused: one the script skipped would be a page
        # the check silently treats as read by both editions.
        parsed = re.fullmatch(r'\[TOPIC\.(\w+)\]\s*:\s*"(\w+)"', entry)
        if parsed is None:
            sys.exit(
                "HELP_TOPIC_EDITIONS holds %r, which is not a `[TOPIC.<name>]: \"desktop\"` "
                "or `\"browser\"` entry" % entry
            )
        name, edition = parsed.groups()
        if name not in ids:
            sys.exit("HELP_TOPIC_EDITIONS names TOPIC.%s, which %s does not define" % (name, IDS_TS))
        if edition not in EDITION_NAMES:
            sys.exit("HELP_TOPIC_EDITIONS gives TOPIC.%s the unknown edition %r" % (name, edition))
        pages[ids[name]] = edition
    return pages


def edition_close(text, start):
    """The index of the `]]` that closes the phrase begun just before `start`,
    balancing the inner `[[ … ]]` a half carries, or -1 when there is none.
    Mirrors `editionClose`."""
    depth = 1
    at = start
    while at < len(text):
        if text.startswith("[[", at):
            depth += 1
            at += 2
        elif text.startswith("]]", at):
            depth -= 1
            at += 2
            if depth == 0:
                return at - 2
        else:
            at += 1
    return -1


def top_level_bar(body):
    """The `||` that splits a phrase's halves, or -1: the first double pipe that
    is not inside a `[[ … ]]` a half carries. Mirrors `topLevelEditionBar`."""
    depth = 0
    at = 0
    while at < len(body):
        if body.startswith("[[", at):
            depth += 1
            at += 2
        elif body.startswith("]]", at):
            depth -= 1
            at += 2
        else:
            if depth == 0 and at + 1 < len(body) and body[at] == "|" and body[at + 1] == "|":
                return at
            at += 1
    return -1


def apply_edition(text, edition):
    """Every `[[edition:…]]` in `text` replaced by the half `edition` keeps.
    Mirrors `applyEdition`."""
    out = []
    at = 0
    while True:
        start = text.find(EDITION, at)
        if start == -1:
            out.append(text[at:])
            break
        out.append(text[at:start])
        close = edition_close(text, start + EDITION_LEN)
        if close == -1:
            out.append(text[start:])
            break
        body = text[start + EDITION_LEN : close]
        bar = top_level_bar(body)
        if bar == -1:
            chosen = body
        else:
            chosen = body[bar + 2 :] if edition == "desktop" else body[:bar]
        out.append(chosen.strip())
        at = close + 2
    return "".join(out)


def phrase_report(text):
    """Walk one file's text and judge each `[[edition:…]]` phrase.

    Returns (problems, phrases). `problems` is a list of (line, message);
    `phrases` is a list of dicts for the manifest, each carrying the two halves
    so a reviewer can read both against the code.
    """
    problems = []
    phrases = []
    at = 0
    while True:
        start = text.find(EDITION, at)
        if start == -1:
            break
        line = text.count("\n", 0, start) + 1
        close = edition_close(text, start + EDITION_LEN)
        if close == -1:
            problems.append((line, "unbalanced [[edition:…]] — no closing ]]"))
            break
        body = text[start + EDITION_LEN : close]
        bar = top_level_bar(body)
        if bar == -1:
            browser = desktop = body.strip()
            kind = "same-both"
        else:
            browser = body[:bar].strip()
            desktop = body[bar + 2 :].strip()
            kind = "split"
        # A nested edition phrase is not supported: the close is found by
        # balancing, so a second [[edition:…]] inside a half would be kept whole
        # and read on both editions. That is a mistake, not a device.
        if EDITION in browser or EDITION in desktop:
            problems.append((line, "a [[edition:…]] half holds a second [[edition:…]]"))
        if browser == "" and desktop == "":
            kind = "empty"
            problems.append((line, "an [[edition:…]] phrase has two empty halves"))
        elif kind == "split" and (browser == "" or desktop == ""):
            # Legal — a line that exists in one edition only — but it is the
            # passage most likely to drift, so the manifest says which edition
            # loses it rather than letting it vanish silently.
            kind = "one-edition"
        phrases.append(
            {
                "line": line,
                "kind": kind,
                "browser": browser,
                "desktop": desktop,
            }
        )
        at = close + 2
    return problems, phrases


def edition_halves(text):
    """The spans of `text` that one edition alone shows: (start, end, edition)
    for each half of every split `[[edition:…||…]]` phrase. A phrase with no
    `||` is the same for both and so is no half of either."""
    halves = []
    at = 0
    while True:
        start = text.find(EDITION, at)
        if start == -1:
            return halves
        body_start = start + EDITION_LEN
        close = edition_close(text, body_start)
        if close == -1:
            return halves
        bar = top_level_bar(text[body_start:close])
        if bar != -1:
            halves.append((body_start, body_start + bar, "browser"))
            halves.append((body_start + bar + 2, close, "desktop"))
        at = close + 2


def web_url_ok(address):
    """Mirrors `webUrl`: https, and a host that is more than a bare port."""
    if not address.startswith("https://"):
        return False
    host = re.split(r"[/?#]", address[len("https://") :], maxsplit=1)[0]
    return host != "" and not host.startswith(":")


def parse_link(text):
    """Mirrors `parseHelpLink`: (kind, id) for `topic:id` / `term:id`, the id
    trimmed, or None."""
    colon = text.find(":")
    if colon == -1:
        return None
    ident = text[colon + 1 :].strip()
    if ident == "" or text[:colon] not in ("topic", "term"):
        return None
    return text[:colon], ident


def link_span(body):
    """Mirrors `linkSpan`: what a `[[…]]` body becomes — ("topic", id),
    ("other", None) for any other form the runtime draws, or None when the
    brackets stay as typed."""
    bar = body.find("|")
    target = (body if bar == -1 else body[:bar]).strip()
    if target.startswith("web:"):
        return ("other", None) if web_url_ok(target[len("web:") :]) else None
    if target.startswith("key:"):
        return ("other", None) if target[len("key:") :].strip() != "" else None
    link = parse_link(target)
    if link is None:
        return None
    return ("topic", link[1]) if link[0] == "topic" else ("other", None)


def span_topic_links(line):
    """Mirrors `helpSpans`, left to right: the (index, id) of every topic link
    the runtime draws as a link — so one inside a backtick code span, which it
    draws as code, is not one."""
    found = []
    at = 0
    while at < len(line):
        if line.startswith("**", at):
            end = line.find("**", at + 2)
            if end != -1:
                found.extend((at + 2 + i, ident) for i, ident in span_topic_links(line[at + 2 : end]))
                at = end + 2
                continue
        if line[at] == "`":
            end = line.find("`", at + 1)
            if end != -1:
                at = end + 1
                continue
        if line.startswith("[[", at):
            end = line.find("]]", at + 2)
            if end != -1:
                span = link_span(line[at + 2 : end])
                if span is not None:
                    if span[0] == "topic":
                        found.append((at, span[1]))
                    at = end + 2
                    continue
        at += 1
    return found


STEP = re.compile(r"^\d+\. ")


def text_blocks(text):
    """The runs of `text` the runtime cuts into spans, each as (string, offsets)
    with the offset in `text` of every character (-1 for the space a paragraph
    joins its lines with). Mirrors the block split of `parseHelpMarkup`, plus the
    lines read on their own: a page's `# ` title and `> ` summary, a term's
    `@name` and `@short`. Other `@` lines are metadata, never drawn."""
    blocks = []
    paragraph = None
    position = 0

    def flush():
        nonlocal paragraph
        if paragraph is not None:
            blocks.append(paragraph)
            paragraph = None

    for raw in text.split("\n"):
        lead = len(raw) - len(raw.lstrip())
        line = raw.strip()
        base = position + lead
        position += len(raw) + 1
        if line == "":
            flush()
            continue
        skip = None
        if line.startswith("@"):
            flush()
            keyword = re.match(r"@(name|short) ", line)
            if keyword is None:
                continue
            skip = keyword.end()
        elif line.startswith("#"):
            skip = len(line) - len(line.lstrip("#"))
        else:
            for prefix in ("> ", "! ", "- "):
                if line.startswith(prefix):
                    skip = len(prefix)
            step = STEP.match(line)
            if skip is None and step is not None:
                skip = step.end()
        if skip is not None:
            flush()
            blocks.append((line[skip:], [base + skip + i for i in range(len(line) - skip)]))
            continue
        if paragraph is None:
            paragraph = (line, [base + i for i in range(len(line))])
        else:
            paragraph = (
                paragraph[0] + " " + line,
                paragraph[1] + [-1] + [base + i for i in range(len(line))],
            )
    flush()
    return blocks


def page_link_report(text, rel, pages):
    """Every link to a page one edition alone reads, judged.

    A link to such a page is fine from that page's own file or from another page
    of the same edition alone, and anywhere else only inside that edition's half
    of a phrase: everywhere else the other edition shows it, and its book has no
    page there. Links are found as the runtime finds them (`helpSpans`), so a
    spelling it reads (`[[ topic:x ]]`) is checked and one inside a code span is
    not. A `@see` line has no halves — the loader reads it before any edition is
    applied — so a `@see` to such a page is always a problem."""
    if not pages:
        return []
    own = None
    parts = rel.split("/")
    if len(parts) == 3 and parts[1] == "Topics" and parts[2].endswith(".md"):
        own = pages.get(parts[2][: -len(".md")])
    halves = edition_halves(text)
    problems = []

    def judge(position, target, may_be_in_half):
        edition = pages.get(target)
        if edition is None or own == edition:
            return
        if may_be_in_half and any(
            lo <= position < hi and half == edition for lo, hi, half in halves
        ):
            return
        line = text.count("\n", 0, position) + 1
        where = EDITION_NAMES[edition]
        if may_be_in_half:
            message = (
                "links to topic:%s, a page only %s reads — move the link into %s's half of "
                "an [[edition:…||…]] phrase" % (target, where, where)
            )
        else:
            message = (
                "@see topic:%s names a page only %s reads, and a @see line is read in both "
                "editions — link to it from %s's half of a phrase in the body instead"
                % (target, where, where)
            )
        problems.append((line, message))

    for string, offsets in text_blocks(text):
        for index, target in span_topic_links(string):
            judge(offsets[index], target, True)
    position = 0
    for raw in text.split("\n"):
        line = raw.strip()
        if line.startswith("@see "):
            link = parse_link(line[len("@see ") :].strip())
            if link is not None and link[0] == "topic":
                judge(position + len(raw) - len(raw.lstrip()), link[1], False)
        position += len(raw) + 1
    return problems


def chord_report(text, known):
    """Judge every `[[key:…]]` in one file's text.

    Returns (problems, chords). The id must be one the table names; a spelled
    chord (`Ctrl+S`, `⌘F`) in the slot where the id belongs is a double
    conversion and is called out by name.
    """
    problems = []
    chords = []
    for match in re.finditer(r"\[\[key:([^\]]+)\]\]", text):
        command = match.group(1).strip()
        line = text.count("\n", 0, match.start()) + 1
        chords.append({"line": line, "command": command})
        if command in known:
            continue
        if re.search(r"[+⌘⌥⌃⇧]|Ctrl|Alt|Shift|Mac|Command", command, re.IGNORECASE):
            problems.append((line, "[[key:%s]] is a spelled chord, not an id — write the id" % command))
        else:
            problems.append((line, "[[key:%s]] is not a chord the book may name" % command))
    return problems, chords


def balanced_markers(text):
    """`[[` and `]]` are link markers; a file that has one more of the first
    than the second left a link open. Checked on the raw text, where every
    phrase and both halves of it are present."""
    if text.count("[[") != text.count("]]"):
        return "unbalanced link markers: %d [[ vs %d ]]" % (text.count("[["), text.count("]]"))
    return None


def leftover_edition(text, edition):
    """After the edition is applied, no `[[edition:…]]` may remain — a leftover
    is a phrase the split could not resolve (an unbalanced one, or a nested
    one). Checked per edition."""
    applied = apply_edition(text, edition)
    if EDITION in applied:
        line = applied.count("\n", 0, applied.find(EDITION)) + 1
        return (line, "a [[edition:…]] survived the %s split — it is unbalanced or nested" % edition)
    return None


def collect_files(language):
    base = CONTENT / language
    if not base.is_dir():
        return []
    return sorted(p for p in base.rglob("*.md") if p.is_file())


def check(language, known, want_manifest, pages):
    problems = []
    manifest = {}
    for path in collect_files(language):
        text = path.read_text(encoding="utf-8")
        rel = path.relative_to(CONTENT).as_posix()
        file_problems = []

        marker = balanced_markers(text)
        if marker is not None:
            file_problems.append((0, marker))
        for edition in ("browser", "desktop"):
            leftover = leftover_edition(text, edition)
            if leftover is not None:
                file_problems.append(leftover)

        edition_problems, edition_phrases = phrase_report(text)
        chord_problems, chords = chord_report(text, known)

        file_problems.extend(edition_problems)
        file_problems.extend(chord_problems)
        file_problems.extend(page_link_report(text, rel, pages))
        if file_problems:
            problems.append((rel, sorted(file_problems)))
        if want_manifest and (edition_phrases or chords):
            manifest[rel] = {"phrases": edition_phrases, "chords": chords}
    return problems, manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 2)[1])
    parser.add_argument(
        "languages",
        nargs="*",
        help="one or more languages to check (default: every language present)",
    )
    parser.add_argument("--json", action="store_true", help="machine-readable report")
    parser.add_argument("--no-manifest", action="store_true", help="skip the manifest")
    parser.add_argument("--manifest-only", action="store_true", help="print only the manifest")
    parser.add_argument(
        "--chords", action="store_true", help="list every [[key:…]] too, not just the edition phrases"
    )
    args = parser.parse_args()

    if not CONTENT.is_dir():
        sys.exit("no content directory at %s" % CONTENT)
    languages = args.languages or sorted(p.name for p in CONTENT.iterdir() if p.is_dir())

    known = known_commands()
    pages = one_edition_pages()
    all_problems = {}
    all_manifests = {}
    total_phrases = 0
    total_chords = 0
    for language in languages:
        problems, manifest = check(language, known, not args.no_manifest, pages)
        all_problems[language] = problems
        all_manifests[language] = manifest
        for entry in manifest.values():
            total_phrases += len(entry["phrases"])
            total_chords += len(entry["chords"])

    total = sum(len(items) for problems in all_problems.values() for _, items in problems)

    if args.json:
        report = {
            "commands": sorted(known),
            "phrases": total_phrases,
            "chords": total_chords,
            "problems": {lang: items for lang, items in all_problems.items()},
            "one_edition_pages": pages,
            "manifest": None if args.no_manifest else all_manifests,
        }
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(
            "Editions check — %d language(s), %d edition phrase(s), %d chord(s)"
            % (len(languages), total_phrases, total_chords)
        )
        if not args.manifest_only:
            if total:
                print("\n%d problem(s):" % total)
                for language in languages:
                    if all_problems[language]:
                        print("  %s" % language)
                        for rel, items in all_problems[language]:
                            for line, message in items:
                                where = "%s:%d" % (rel, line) if line else rel
                                print("    %s  %s" % (where, message))
            else:
                print("\nno problems")
        if not args.no_manifest:
            # The pages one edition alone reads: the other edition's book has no
            # such page, so the whole of each is the shell's claim to re-check.
            print("\npages one edition reads — %d:" % len(pages))
            if not pages:
                print("  none")
            for page, edition in sorted(pages.items()):
                print("  %-28s only %s" % (page, EDITION_NAMES[edition]))
            # The review surface: the passages that read differently by edition.
            # A chord is not one of these — it resolves per keyboard, not per
            # edition — so it is listed only on request.
            print(
                "\nmanifest — %d passage(s) that read differently by edition:"
                % total_phrases
            )
            for language in languages:
                phrases_in_lang = [e["phrases"] for e in all_manifests.get(language, {}).values()]
                if not any(phrases_in_lang):
                    continue
                print("  %s" % language)
                for rel in sorted(all_manifests.get(language, {})):
                    entry = all_manifests[language][rel]
                    if not entry["phrases"] and not args.chords:
                        continue
                    rows = []
                    for phrase in entry["phrases"]:
                        note = {
                            "same-both": "same on both",
                            "split": "differs",
                            "one-edition": "only in %s"
                            % ("the browser" if phrase["desktop"] == "" else "the shell"),
                            "empty": "empty",
                        }[phrase["kind"]]
                        rows.append((phrase["line"], note, phrase["browser"], phrase["desktop"]))
                    if args.chords:
                        rows.extend(
                            (chord["line"], "key %s" % chord["command"], None, None)
                            for chord in entry["chords"]
                        )
                    rows.sort(key=lambda row: row[0])
                    print("    %s" % rel)
                    for line, note, browser, desktop in rows:
                        if browser is None:
                            print("      %4d  %s" % (line, note))
                            continue
                        print("      %4d  %s" % (line, note))
                        for label, half in (("browser", browser), ("shell", desktop)):
                            text = " ".join(half.split())
                            if len(text) > 74:
                                text = text[:71] + "…"
                            if text:
                                print("          %-7s %s" % (label + ":", text))

    sys.exit(1 if total else 0)


if __name__ == "__main__":
    main()
