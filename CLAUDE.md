SHORT PROJECT CONTEXT

Project: ByteRipperWeb — the browser edition of ByteRipper, a tool for
comparing and editing two binary firmware dumps. Same question as the macOS app
(*is this chip's content the same as the one that works?*), reachable from any
bench on any operating system without installing anything.

Two documents are the plan of record, in this order:
- `Design/ANALYSIS.md` — which features are in scope, which are adapted, and
  which the browser takes away. Read it before proposing anything structural.
- `Design/IMPLEMENTATION_PLAN.md` — the technical decisions and the milestones,
  each with a definition of done. Read it before writing code.
- `Design/GAPS.md` — what is still left to port and what the web edition will
  not support, as tables to prioritise from. Keep it current in the same change:
  closing a gap moves its row to Closed, a new `later —` entry in the module map
  belongs to a row, and a dropped or adapted feature gets one.

The macOS reference implementation is a sibling clone at `../ByteRipper` (or
`$BYTERIPPER_REPO`). Read the Swift before inventing a mechanism: it has
already answered most of these questions, and its tests are the specification a
port is checked against.

Stack:
- TypeScript, strict. Vite. React 19 for the chrome around the canvas.
- No backend. Static hosting; files never leave the machine.
- Chromium is first-class (File System Access API, save in place). Firefox and
  Safari work fully but save through the download flow, and the UI says so.
- Long-running work in Web Workers, always cancellable, always with progress.
- No dependency is added without a reason worth writing down.
- One runtime dependency besides React: `posthog-js` (pinned), for the
  anonymous usage statistics. Only `src/platform/analytics` loads it, and
  upstream's `Design/ANALYTICS.md` is the contract of what may be sent.

Running it:
- Start the dev server as plain `npm run dev`, with no flags. Which names it
  answers to, and on which port, is this machine's business rather than the
  repository's, and lives in the untracked `.env.local` — `vite.config.ts`
  reads it on every start, and `.env.local.example` says which keys it holds.
  A `--host` or `--port` on the command line overrides all of it and takes the
  address away from whichever machine was using it: leave the flags to the
  config. Never commit an address into `vite.config.ts`.
- The server binds every interface on purpose — one on loopback alone is one no
  other machine on the bench's network can open, whatever names it answers to.

Architecture:
- `src/core/` — pure TS: chunked storage, piece table, diff, search, segments,
  bookmarks, undo. No DOM, no React. This is the unit-tested half.
- `src/firmware/` — pure TS: UEFI image parser, FIT, ME analysis.
- `src/workers/` — diff, search, minimap build, firmware parsing.
- `src/render/` — canvas renderers, imperative, no React.
- `src/state/` — stores bridging workers and React.
- `src/ui/` — React components.
- `src/tools/` — one directory per tool module. A tool depends on
  `src/firmware/` and on shared code, never on the app and never on another
  tool. Code two tools both need moves to shared code.

Workspace and project format (`Design/WORKSPACE.md`, "Versions"):
- A build opens the session and projects every earlier released build wrote —
  a window's workspace and `Project.json` from version 2 on. A newer version is
  refused, never guessed at.
- An added optional field needs nothing. Anything else an earlier record cannot
  be read through — a required field, a rename, a changed meaning — raises
  `WORKSPACE_VERSION` (and its copy in `desktop/projects.cjs`), adds a step to
  `MIGRATION_STEPS`, and adds the new version's fixture. Fixtures already there
  are never rewritten.
- A `Kept/` log record whose body changes gets a new tag; the old tag stays
  readable.

Important rules:
- Domain code is pure TypeScript, modular, and unit-testable.
- Internal byte ranges are half-open: [start, end). Dialogs may use an inclusive
  end, but must convert at the edge.
- The app has two file slots: File A and File B. File B is optional; with one
  file the app is in single-file mode.
- Hex view shows 16 bytes per row plus the decoded text column.
- Comparison is by absolute zero-based offsets only. No block matching, no diff
  alignment.
- Difference state is background colour; unsaved modification is red foreground;
  a byte that is both shows both. State is carried by colour *and* form, so it
  survives a theme switch and colour blindness.
- Very large files are read in chunks and never loaded whole.
- A table whose rows open and shut does it in motion, as an outline view does:
  the rows below slide, the rows of the branch fade in or out under them. Every
  such table goes through the one hook, `useTreeMotion`
  (`src/ui/toolPanel/treeMotion.ts`) — the UEFI tree, the ME tree, the FIT
  table — and a new one does too, never a motion of its own and never none.
- The hex grid draws through a glyph atlas and repaints dirty regions only. When
  drawing lags, fix what is repainted; do not cache what was painted.
- One workspace per browser tab. No in-app tabs and no window management —
  that was a deliberate decision, not an omission. A pane or a fragment panel
  leaves a tab one of two ways: dragged — a pane by its header, a panel by its
  pill — onto another tab of the app, or **Open in New Tab**, which sends it on
  into a new tab (the owner's decisions, 2026-10-23). The file sessions
  under the panes are not the page's, though: every document lives in the
  session host, one `SharedWorker` for every tab and every window of the app,
  and a pane is a view of one (`Design/FILE_SESSIONS.md`). Nothing in the page
  holds a `BinaryDocument`; an edit is a request, a host-side job an operation. **The desktop
  shell is the exception** (the owner's decision, 2026-10-22): one process,
  several windows, one workspace, panes and panels carried between windows
  (`Design/DESKTOP_WINDOWS.md`), its windows holding tabs (`Design/DESKTOP_TABS.md`).
- **Every additional window opens as a panel in the fragment dock.** A part, the
  help book and the Agent window each take a pill in the dock along the bottom
  edge and rise from it as the panel over the panes; a new one is another kind
  of panel beside them (`workspaceStore.helpPanel`, `agentPanel`), never a
  floating window, a modal or a corner of its own. At most one per kind, raised
  when asked for again; Esc folds it, ✕ on the pill closes it. In the desktop
  shell the help — the app's, not a workspace's — is a window of its own
  instead (`Design/DESKTOP_WINDOWS.md`, D7), and the annotations, the Agent and
  Intel CPUID Lookup are tabs beside the dumps, one per kind, as upstream's are
  (the owner's decisions, 2026-12-09); a part stays a panel.
- **The agent service is the app's, not a page's** (the owner's decision,
  2026-12-09). In the desktop shell it runs in the main process
  (`desktop/agent.cjs` over `src/core/agent/agentHost.ts`, built by
  `npm run build:agent`): the endpoint, the protocol, the log and the tools'
  statistics live there, and go on whatever window or tab closes. A window of
  the workspace runs the calls sent to it against its documents; the Agent
  tab and the toolbar's button only show what the service says. Nothing that
  is the service's goes back into a page.
- **A name the help puts in bold is a promise.** After renaming anything
  user-visible, or editing a help page that quotes the interface, also run:
  `python3 Skills/help-names/scripts/help_names.py`
  It looks up every `**Menu ▸ Item**` the book names in that language's
  catalogue (`src/core/localization/catalogues/<language>.strings`). A miss is
  the page drifting from the app, the app needing the page's better name, or a
  control reaching the screen without `L()` — which `help-coverage` cannot see,
  since it only knows the strings that went through `L()`.
- **A page the browser and the shell both read carries two forms for it.** The
  two editions differ — the browser keeps some chords for its own tabs and saves
  through a download; the shell binds them and saves in place — so a page holds
  `[[key:…]]` chords and `[[edition:…||…]]` phrases rather than one prose word
  (`Design/HELP.md`, "One set of files, two editions"). After editing a help
  page, adding or re-wording a chord, or porting an upstream change a page
  names, also run:
  `python3 Skills/help-editions/scripts/help_editions.py`
  It fails on a chord written as a spelling instead of an id, an unbalanced or
  nested edition phrase, a phrase one side of the split cannot resolve, and a
  link to a page one edition alone reads (`HELP_TOPIC_EDITIONS`) that the other
  edition would show. Its
  manifest lists the passages that read differently by edition; the shell's half
  of each is the claim to re-check, being the one the browser never shows. As
  with `help-names`, it checks the forms, not the truth — a well-formed phrase
  that says the wrong thing is found by reading the code.
- **The help is technical documentation, not a translated interface.** It is
  written in a strictly technical register — no slang, no Americanisms — and the
  Russian and German are not calques of the English: they are help of their own,
  carrying the same meaning in their own idiomatic language. The English fixes
  what a page says, not how it says it, so a wording that reads as
  translated-from-English is a wording that is wrong. This governs the words the
  web owns; what the macOS app already has in a language is copied word for word
  (`Design/LOCALIZATION.md`, "Whose words"). The rule and its examples: "The
  tone, and why a translation is not a copy".
- **A help page describes what the reader can do, not how the code does it**:
  no step-by-step algorithm, no inventory of edge cases. Every sentence must be
  something the reader needs to use the feature; exact rules go in code
  comments and tests (`Design/HELP.md`, "Writing a page, in any language").

Skills:
- Skills live in the repo, committed under `Skills/<name>/`: `SKILL.md`
  (frontmatter `name` / `description` on line 1), plus optional `scripts/`
  (deterministic, stdlib-only) and `reference/`.
- `.claude/` is never committed. For a real `/name` on a machine, add the local
  gitignored hook once:
  `mkdir -p .claude/skills && ln -s ../../Skills/<name> .claude/skills/<name>`
- A skill's run is a diff to review, never a blind rewrite.

Relationship to ByteRipper:
- The macOS repository is the reference implementation and the source of truth
  for firmware knowledge. A parser fix belongs there first.
- `Skills/port-from-byteripper/` reports what changed upstream since the commit
  in `PORT_STATE.json`, mapped onto this repository through the module map,
  `Skills/port-from-byteripper/reference/module-map/` — one file per module,
  read and edited through `Skills/port-from-byteripper/scripts/module_map.py`
  rather than by hand.
- The clone is found at `../ByteRipper` or via `$BYTERIPPER_REPO`.
- Keep the module map current as part of doing the work. A stale map makes every
  future run lie.
- ByteRipper is the master: port its behaviour and its code structure, so the
  two stay comparable symbol by symbol. Every ported declaration carries an
  anchor naming the upstream one — `@upstream <path>#<Type.member>` — and
  anything that deliberately does not follow upstream says so with
  `@upstream-differs <why>` or `@web-only <why>`. Upstream declarations left out
  on purpose are `unported` entries in the module map, with the reason.
  `python3 Skills/port-from-byteripper/scripts/check_anchors.py` checks all of
  it; run it after porting.

Third-party data:
- The GUID catalogue, the ME databases, the microcode catalogue and the CPUID
  table (github.com/maxshevelev/IntelCPUID) are fetched live from GitHub, as
  ByteRipper does: lazy and single-flight. Freshness is the
  desktop's own rule (`Freshened`): a body is held for a day, a body younger
  than that is not asked for at all, an older one is answered at once with the
  check running behind it, and a check that cannot be made keeps what is held.
  Unlike the desktop, that body, its validator and both of the rule's dates live
  in the Cache API, so a bench without network still has yesterday's databases —
  and the tool shows their date, so yesterday's data is never mistaken for
  today's. A check costs no bytes only where CORS lets this code read the
  `ETag` and send `If-None-Match` (which is `api.github.com`); at
  `raw.githubusercontent.com` the `ETag` is unreadable and a script-set
  `If-None-Match` is refused by the preflight, so there the request goes out
  with `cache: "no-cache"` and the browser revalidates the copy it holds with
  the validator it stored (`max-age=0` + `If-None-Match` on the wire, a `304`
  back). Measured in a browser; `cachedSource.ts` records the numbers.
- Each source sits behind an interface so tests install their own. A test that
  reaches the network is a test that fails on a train.
- The upstream projects these come from (UEFITool, MEAnalyzer, CPUMicrocodes)
  are credited in the README, as they are in ByteRipper.
