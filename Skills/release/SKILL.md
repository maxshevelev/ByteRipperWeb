---
name: release
description: Cut a ByteRipperWeb release — set the version to the upstream release the port was last brought level with, build the Windows build and check it, write the notes, tag, push and publish the GitHub release. Use when asked to make, cut or publish a release, or to prepare one ("сделай релиз"). Invoke as /release.
---

# Releasing ByteRipperWeb

A release is an annotated tag on `main` and a GitHub release carrying five
files:

- **`ByteRipper-<version>-setup.exe`**, **`ByteRipper-<version>-portable.exe`**
  and **`ByteRipper-<version>-win.zip`** — the optional Windows build
  (`desktop/`, D15). The setup is the one that starts fast and the one the
  build's **Check for Update…** installs;
- **`SHA256SUMS`** and **`SHA256SUMS.sig`** — the checksums the update checks
  the setup against, and their Ed25519 signature, which it checks first with the
  public key the build carries (`desktop/release-key.cjs`). All three names are
  looked up by the installed app in the release it updates to, so they must be
  spelled exactly so.

**The single-file page is not published.** `npm run build:single`
(`ByteRipperWeb-<version>.html`, the whole app in one file to open from disk)
still builds, but it is no release asset and the release script does not make
it: the browser's edition of a release is the hosted page (below). Do not
attach it, and do not mention it in the notes (the owner's decision,
2026-11-08).

**The signing key is never on GitHub.** It lives at
`~/.config/byteripperweb/release-ed25519.pem` (or `$BYTERIPPER_SIGNING_KEY`),
made once by `release.py keygen`, with a copy kept offline: whoever can upload
to a release cannot sign, and an installed build runs nothing unsigned. A lost
key means the installed builds can no longer update themselves — a new key
reaches them only by a manual install — so `keygen` refuses to overwrite one.

**The hosted page moves with the release, and only with it.**
`.github/workflows/deploy-pages.yml` builds https://maxshevelev.github.io/ByteRipperWeb/
from the latest `v*` tag, so pushing the tag in step 5 is what publishes it. A
push to `main` updates only the development preview,
https://maxshevelev.github.io/ByteRipperWeb/preview/, whose landing screen says
"ByteRipper <version>-dev" — as the dev server's does. (Both are one origin, so
they share the browser's storage — settings, bookmarks, the pattern library,
the cached databases.)

There is no macOS build here — the native app in the upstream repository is
the Mac's.

**The version is upstream's, and a build of ours.** A release is numbered
`<upstream>-<n>`: `<upstream>` is the upstream release this edition was last
brought level with — `MARKETING_VERSION` in the ByteRipper clone's `project.yml`
at the port baseline (`PORT_STATE.json`) — and `<n>` counts the builds of this
edition made against it, from 1 (0.9.0-1, 0.9.0-2 …; upstream 0.9.1 starts at
0.9.1-1). A bug-fix release changes only `<n>`; a port that moves the baseline
past an upstream bump changes `<upstream>` and resets `<n>`. The landing screen
signs off with it ("ByteRipper 0.9.0-2") and compares it with the latest
release to say when a newer one is out: the number is compared part by part
(`src/core/updates/appVersion.ts`), and `-2` is *after* the bare release, not a
pre-release of it as semantic versioning would say. The tag is `v<version>`.

The mechanical parts are a script; the notes are the work.

```bash
python3 Skills/release/scripts/release.py version          # upstream's version into the package files
python3 Skills/release/scripts/release.py version --check  # or only check them
python3 Skills/release/scripts/release.py build            # release/<version>/: the setup, the .exe, the .zip, SHA256SUMS(.sig)
```

## The browser's edition alone

When the owner wants the hosted page updated and no Windows build, the version
is tagged and no GitHub release is made: the page is built from the newest
`v*` tag, while the installed builds and the website's download buttons ask
for the latest GitHub *release*, and so stay where they are.

1. Steps 1 and 2 below, then `npm run check` and the help checks; no `build`,
   no notes.
2. The tag goes on a commit Pages has not deployed yet (see the end of step 6),
   and is pushed together with it, so that the first run already sees it:
   `git push --atomic origin main v<version>`.
3. No `gh release create`. Check that the *Deploy to Pages* run has finished,
   that the hosted page says "ByteRipper <version>", and that
   `gh release list` still has the earlier release as the latest.

The number is spent: the next release, Windows included, takes the next build
number, and its notes cover everything since the last GitHub *release*, not
since the last tag.

## Steps

### 1. Before anything

- On `main`, clean tree, up to date with `origin/main`.
- **The port is current, or knowingly not.** Run
  `python3 Skills/port-from-byteripper/scripts/port_report.py`: with upstream
  commits waiting, either wait for the port or cut the release — the notes
  cover only this build either way (step 4).
- The ByteRipper clone is fetched and contains the baseline commit — `version`
  reads `project.yml` there.

### 2. The version

```bash
python3 Skills/release/scripts/release.py version
```

Writes upstream's version at the baseline into `package.json` and
`package-lock.json`, and prints what changed. `desktop/` has no version of its
own: `desktop/electron-builder.config.cjs` hands the web's to electron-builder,
which would refuse it in `desktop/package.json` because it is not semver. If nothing changed, the version is already set.

`<n>` is read from the tags: the script takes one past the highest `v<upstream>-<n>`
already made, so a second release on the same upstream number is simply the
next build, and a version it has prepared and you have not yet tagged is kept
rather than skipped. Check that the number it printed is the one you mean.

### 3. Build and check

```bash
python3 Skills/release/scripts/release.py build
```

Runs `npm run check` and both help checks first (`--skip-checks` to leave them
out when they have just run), then:

- `npm run dist:win` in `desktop/` — x64 setup, portable `.exe` and `.zip`, with
  upstream's icon (`desktop/make-icon.py`); the script checks the icon is in
  the executable, and `LICENSE.txt` and `THIRD_PARTY_NOTICES.txt` beside it. A
  dependency that ends up in a build gets its entry in `THIRD_PARTY_NOTICES.md`. It is cross-built on the Mac. Where
  `~/.config/byteripperweb/windows-signing.json` names a certificate, every executable and library
  is signed with it and time-stamped (`desktop/windowsSigning.cjs`, `brew install osslsigncode`),
  and the script checks that; without the file the build is not signed, and the script says so.
  This comes before `SHA256SUMS`, which is of the signed files.
  The installer and the portable `.exe` are made with electron-builder's NSIS
  3.12 toolset (`toolsets.nsis` in `desktop/package.json`): its default, NSIS
  3.0.4, has an Intel-only `makensis`, which a Mac without Rosetta cannot run
  (macOS 27). The setup is the assisted wizard (`oneClick: false`), for the
  first installation; an update run from **Help ▸ Check for Update…** passes
  `--updated`, and `desktop/build/installer.nsh` makes that run ask nothing and
  start the new build, in a window cut down to its progress bar. The same file
  makes the installer's window DPI-aware, adds the folder page itself, and with
  `installerTheme.nsh` makes the installer and the uninstaller follow the
  Windows colour mode. After a change there, look at every page in both modes:
  NSIS draws classic dialogs, and a page that is missed stays light.

Everything lands in `release/<version>/` (git-ignored) with `SHA256SUMS`, signed
and the signature checked against the build's public key.

### 4. The release notes

Written to a file in the scratchpad, never committed. The notes are for the
end user, and they cover this release only: what it added and what it fixed,
in the reader's words. They do not say that upstream has commits this build
does not carry — a port that is not level is a reason to wait (step 1), not a
line in the notes. Upstream's shape, which this edition's releases keep:

- **Title:** `ByteRipperWeb <version> — <what the release is about>`, lower
  case after the dash.
- **Opening paragraph:** what the release is about, in two or three sentences
  — short and dense, a look at the changes rather than a list. This is the
  paragraph the empty screen's **What's new** prints (`firstParagraph` of the
  release body, `src/core/updates/releaseNotes.ts`), so it is read on the
  bench, not on the release page: it carries no link to upstream and no word
  on which upstream release the build is level with — a developer's detail the
  screen does not need.
- **`###` sections**, the larger themes first, each a short paragraph and
  bullets with the feature in **bold** where it starts; then `### Smaller
  things` and `### Fixes` — a fix says what the user saw go wrong.
- **The footer**, verbatim: `reference/notes-footer.md`.

Read the commits since the last tag (`git describe --tags --abbrev=0`,
`git log --oneline <tag>..HEAD`), not only their subjects. Port commits name
what came from upstream; say it in the reader's words, not the port's.

### 5. Tag, push, publish

```bash
git add package.json package-lock.json
git commit      # "Set <version>, the upstream release this edition is level with"
git tag -a v<version> -m "ByteRipperWeb <version>"
git push origin main v<version>
gh release create v<version> release/<version>/ByteRipper-<version>-setup.exe \
    release/<version>/ByteRipper-<version>-portable.exe \
    release/<version>/ByteRipper-<version>-win.zip release/<version>/SHA256SUMS \
    release/<version>/SHA256SUMS.sig \
    --title "ByteRipperWeb <version> — …" --notes-file <notes.md> --latest
```

Publishing is outward-facing: confirm with the owner before `git push` and
`gh release create` unless they asked for the release outright.

### 6. Verify

```bash
gh release view v<version> --json name,tagName,isDraft,isPrerelease,assets
```

Five assets — no `.html` among them — the tag is the latest release, and the CI run on the tagged
commit is green (`gh run list --limit 3`). The *Deploy to Pages* run for the
tag has finished, and https://maxshevelev.github.io/ByteRipperWeb/ says
"ByteRipper <version>" on its landing screen. Report the release URL.

**A tag on a commit `main` has already deployed publishes nothing.** Pages
names a deployment after the commit, and the tag's run deploys the same commit
the push to `main` did a few minutes earlier: the run reports success, and the
site keeps the earlier copy, whose root is still the previous release (check
the page's `last-modified`, or the version in its script). This happens
whenever the release tags the last commit pushed to `main` without a commit of
its own, as when the version was already set by the port. A push of the next
commit to `main` deploys the root from the newest tag under a new commit and
puts it right; a re-run of the tag's workflow does not, being the same commit.
