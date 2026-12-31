# The code-analysis client and the Code panel — desktop shell only

> The client of upstream's analysis server (`byteripper-server`) and the Code
> panel that reads what it serves, ported into the desktop shell. **Desktop
> shell only.** The browser edition has none of it. The server stays
> upstream. Gaps G135–G144 (`Design/GAPS.md` §1.11).

## The owner's decisions (2026-12-17)

- **The client and the Code panel are ported; the server is not.** This
  replaces, for the client and the panel, the decision of 2026-12-10 that left
  the whole code-analysis service out. What stays upstream:
  - `Packages/ByteRipperServer`, `Packages/CASService`, `Packages/HTTPService`;
  - the store's only writer: the server's own `ContentStore` and
    `byteripper-cas`;
  - the Ghidra host's work: owners, projects, leases, publishing, and writing
    the review kit the server hands out;
  - the Ghidra skills (`Skills/ghidra-uefi`, `Skills/ghidra-ec`,
    `Skills/review-roles`).
- **Electron only.** The browser edition does not connect to an analysis
  server, shows no code badge, no **Open with Code** and no Settings ▸ Code
  Analysis. A browser would need the server to answer CORS preflights, to be
  reached over HTTPS from a page on HTTPS, and to pass Chrome's Private Network
  Access, and it would keep the token in a page. The shell's main process has
  none of those problems and already hosts the agent service.
- **A project keeps no code analyses** (upstream `934236ca`, the owner's
  decision). No `Analyses.bundle` beside `Project.json`, no store reference.
  A project's Code screens read the store as the session's do.

## The owner's decisions (2026-12-18)

- **The shell has no analysis store of its own.** Upstream's local store
  (`~/Library/Application Support/ByteRipper/Analysis`) has nothing to stand
  for: the analyses come from a server, through its mirror.
- **"PC" for upstream's "Mac".** The shell runs on Windows and Linux too, so
  upstream's words that name "this Mac" say "this PC", in every language.
- **The token decides, as upstream's `e995d6b1` has it.** There is no mode to
  choose, and the web's own **Disconnect** button is gone. With a kept token the shell connects; the tab shows **Kept on this PC**
  in the token field's place, never the token. **Remove Token…**, asked first,
  deletes the token (the sealed file) and disconnects; the address and the
  copy already made stay. A token is replaced by removing it and entering the
  new one. Without a token the shell reads the copy it already has of the
  store it last read (`StoreMirror.copy`), with no server asked: what the copy
  lacks stays missing. A machine that never had a server reads nothing.

## What the client is

Upstream's app reaches a served store under `/cas/v1` (`SERVER_PLAN.md` §4
upstream) and keeps a mirror of it on the machine (§5). With projects keeping
no analyses, **the app never writes the store itself**: for stages 1–9 a
token with `cas.read` is enough. The agent's `ghidra_*` tools (stage 10) reach
the Ghidra role under `/ghidra/v1` and need `ghidra.use`; a review they publish
is the server writing its own store on their behalf, and needs `cas.write` on
the token as well (`SERVER_HEADLESS_PLAN.md` decision 4 upstream).

| Upstream | Here |
|---|---|
| `RemoteStore` (`URLSession`) | the main process, on Node's `fetch`: `hello`, objects checked against their SHA-256, a cut artifact's root and index, `objects/parts` gunzipped, the `changes` long poll, the `heartbeat` stream; a call the server puts off (429 or 503 with `Retry-After`, up to a minute) is made again, three times at most (`ServerPatience`); the lists of modules, library entries and GUIDs are asked by their `ETag` and read only when new |
| `StoreMirror`, a `ContentStore` in `Analysis Mirrors/<store id>/` | a read-only mirror on disk under the shell's `userData`: objects by digest, fetched when first read and kept (they never change); manifests and review histories; the GUID registry, the EC register files, the library's index and history. A module the change feed names is copied again, and everything when the store id or the epoch changes |
| `CodeAnalysisLocation` (UserDefaults, a token file) | the main process: the address in the shell's settings, the token through `safeStorage`; the connection's states, the heartbeat's verdict (alive, doubtful, lost) and the network coming and going |
| `CodeStoreWatcher` (FSEvents on the store's directory, the mirror's included) | the change feed, relayed to the pages over IPC: the mirror is written by the main process alone, so nothing needs to watch its directory |
| the server chosen by its token: connected with one; without one, the copy this Mac has — the mirror, or the local store an earlier build kept | connected with a token; without one, the copy of the store last read, or nothing: the shell has no store of its own |

- **The page never holds the token or a path.** It reaches the client through
  a narrow IPC bridge in `preload.cjs`: the connection's state, the manifests,
  an object by digest, a subscription to the changes. This is upstream's own
  policy for a shell (`CAS_SERVICE_PLAN.md` §5.2).
- **One client for the whole app.** All windows and tabs share one connection
  and one mirror, which outlive any window. This matches the agent service
  (`desktop/agent.cjs` over `src/core/agent/agentHost.ts`).
- **Connected before the list is copied.** The client is connected once the
  server has taken the token; its list of analyses is copied behind that
  (`CodeAnalysisLocation.isCopyingList`), and whoever asks for a module of the
  catalogue waits for the end of it. Each list's tag is kept in the mirror
  (`served-tags.json`) for the next run of the same build, named by the content
  of the built client (`buildMark`), so an unchanged list is answered 304. A
  mirror damaged in part is therefore trusted until that list changes; deleting
  its folder copies everything again.
- **A way that falters is not a server lost.** Through a relay a stream can go
  quiet, or a long poll be cut, while the server answers everything else. Shortly
  before a late heartbeat would be a doubt, a second stream is opened beside the
  first, which is let go only once the second is heard, since a relay may also
  hold beats back; a second one that brings nothing is tried ever later
  (`HeartbeatStreams`). The feed's poll is asked again, three times in a row at
  most, while beats arrive. Where the connection is lost all the same, the
  Analysis Server tab keeps its tree, says so in its top line, and reads the
  catalogue again in place.
- **Offline, the mirror is read as it is.** A lost connection costs the new
  analyses, never the ones already fetched.
- **Long work stays cancellable and shows progress.** That covers a full sync
  and hashing the candidates in a dump.
- **The module map splits each package where it is ported.** Upstream's client
  and server share `Packages/CodeAnalysis` and `Packages/GhidraHost` file by
  file: the mirror is a `ContentStore`, and the agent's tools are built on the
  host's request types. The server-only files and tests are listed in
  `notApplicable` at the stage that ports the package, from what the client's
  files import (stage 1 for `CodeAnalysis`, stage 10 for `GhidraHost`).

## The stages

Each stage builds, tests and is committable on its own. From stage 3 on, each
one carries its own help and localization (en, ru, de, uk) in the same change,
and every stage keeps the module map and `GAPS.md` current.

| # | Gap | Stage | Done when |
|---|---|---|---|
| 0 | — | **The decision on record.** This document, `ANALYSIS.md`, `IMPLEMENTATION_PLAN.md` (M14), `GAPS.md` §1.11 and §2.1, and the module map: the client's packages move from `notApplicable` to planned modules, the server's packages stay there, and the `unported` entries are re-labelled `later —`, each with its gap where the stage is clear. | the check is clean |
| 1 | G135 | **The read model**, pure, in `src/core/codeAnalysis/`: the manifest model and `ServedStoreProtocol`, `CodeArtifact`, `CodeModel`, `ModuleLayout`, `CodeSyntax`, the code's nodes and usages, the code-index query, explanations, records, interfaces, the module summary, the EC flash data decoder, `AnalysisProfiles`. The artifact is untrusted input: a known `script_version` is read, an unknown one refused, the C drawn as text. `CodeAnalysis`'s server-only files are listed in `notApplicable`; what reads the store on disk waits for stage 2. | upstream's tests of these files pass here, the malformed and unknown-version artifacts among them — done 2026-12-17, G135 closed |
| 2 | G136 | **The client and the mirror** in the main process, with the IPC bridge. | unit tests on a stand-in transport — an epoch change, a 403 naming rights, a doubtful and a lost heartbeat, the network lost and regained, a corrupt object — and one run against a real `byteripper-server` — done 2026-12-18, G136 closed |
| 3 | G144 | **Help pages for the shell alone.** The book learns to leave a whole page out of the browser's edition, and `help_editions` checks it, before the first page about the client is written. | a shell-only page is absent from the browser's book, its contents and its search; the checker fails on a link to it from a page both editions read, unless the link is inside the shell's half of an edition phrase — done 2026-12-18, G144 closed |
| 4 | G137 | **Settings ▸ Code Analysis** and the server indicator: address, token, the states (connecting, connected, doubtful, refused with the rights lacking, unreachable). | every state shown and localized; the help names it — done 2026-12-18, G137 closed |
| 5 | G138 | **Which nodes have code**: which nodes are modules (`UEFICodeScan`), the index over the mirror with the size prefilter, hashing in a worker, refreshed on edits and on the change feed; the badge in the tree and its legend; the module file's code marks. | an empty mirror hashes nothing; a changed byte takes the badge away; a compressed module is badged once its branch is read — done 2026-12-18, G138 closed |
| 6 | G139 | **Open with Code**: one opening for the menu, the double click, the EC image row's (i), `open_code` and an annotation (`UEFICodeOpening.prepare`); a fragment-dock panel with the Code badge, its bytes read-only through the existing part view; carried between tabs and windows as Code. The workspace's code state is optional fields of a panel and of a tab, so `WORKSPACE_VERSION` does not change. | opened, carried, restored by a relaunch; a workspace written before the stage still reads, and one with a Code panel reads in the browser as the part's bytes; a missing artifact opens the part as its bytes — done 2026-12-18, G139 closed |
| 7 | G140 | **The code pane**: the function list, the listing (offset in the module, bytes, mnemonic), the C, ASM/C, selection kept with the bytes, links to callees, jumps, globals and GUIDs, Back and Forward, the stale banner, the dump bar that folds the bytes. Every outline that opens and shuts goes through `useTreeMotion`. | upstream's reader-state and navigation-rule tests pass; the page stays responsive on a large module — **done 2026-12-18** (stages 7a–7e); the dump's height dragged, the plain-click highlight and the bytes plate go with G141 |
| 8 | G141 | **The rest of the reader**, each part shippable alone: the navigator's other lists (strings, POST writes, status codes — **8e1, done 2026-12-19**: the switch from the module's profile, Strings and POST tables under the panel's header, Status, the empty list's reason, a row putting its bytes or its call on screen with the list staying in front; **8e2, done 2026-12-19**: the Interfaces tab — the module's dependency expression read from its firmware file as the panel opens from the UEFI tree, its conditions named by the GUID registry over the catalogue, what each GUID is and where the code uses it, then what the module installs, locates and is notified of with each interface's purpose, condition, GUID and place, a place opening the call selected in the C; a panel brought back with the workspace reads it from the parent dump's tree, **8j2, done 2026-12-21**; the navigator's tables one code and one style as upstream's (**done 2026-12-19**: every list and tab drawn by `CodeNavigatorTable` and `CodeNavigatorTree` over the window's grey, the inset selection, upstream's marks — a function's review level, a group's sign, a library's badge, an interface's kind; the call tree selecting the node alone); records, the chip read's run-time data); the recipes (with the versions line in 8k2); find in the code, a name's occurrences (**8a, done 2026-12-18**: a click highlights, Find Next and Find Previous step, the counter beside ASM and C), the word under a right click (**8b, done 2026-12-18**: Copy Name, Show Only This Path / Show All Paths, Jump to Definition, Show in Dump, Copy; Show Usages with the usages; the header as upstream's title row — the name, ASM/C, the occurrence counter at the right, the stale line under it — and Back and Forward the window's commands, asking the code pane with the keyboard first); find in the code (**8c, done 2026-12-18**: the panel's Find bar stands over the code and reads the C of the function on screen — Case Sensitive and Whole Word, no encoding, the matches in grey and the current one under the yellow plate, Return, ‹ ›, Find Next and Find Previous wrapping, Find with text selected in the C taking it, the code's own Recent Queries; the Search tab over every function moves to 8e with the navigator's tabs, the description's side to 8g with the description); the function and explanation popovers (**8d, done 2026-12-18**: a click on a constant's name, a type, a field, a named global, a p-code operation or the removed blocks' line opens what it stands for beside it, the name underlined with the question-mark pointer; a click on a call opens the called function's name, signature, plate and **Go to Function**; a drag that selects opens nothing, a double click keeps the popover; the removed blocks' places go to the listing and Back returns; Show Usages and Jump to Definition come with the usages in 8e, the GPIO pin with the records in 8f, the review's mark with the navigator's marks in 8h, and the comment reflow, `CodeCommentReflow`, with the code fonts in 8i — **8i, done 2026-12-21**: the C, the listing and the diff in the dump's font at **Code Line Spacing**, the comments in **Comment Font**, a `/* … */` comment read as one paragraph — and **8j2, done 2026-12-21**: Back and Forward carried across a new revision, the pointer over a function's row in the grouped order and over a node's row saying where its review stands — and **8j3, done 2026-12-21**: the bytes' height dragged by the dump bar, the yellow plate on the bytes a name of data stands for, the navigator's lists a step and a half under the code's size — and **8k1, done 2026-12-23**: the library's own review of an entry read from its object (`LibraryEntryReview`, shown by none of the panel, read by the agent's `code_query` with G143), the titles over the code and in the navigator's head, the stale banner and the dump bar's words following the code's size, the tabs' trees keeping their top row as it changes — and **8k2, done 2026-12-23**: the versions line under the module's name naming the analysis and the Ghidra version, a plain line, another recipe's analysis drawn in the same panel as the store's later reading, and the review's group before the name over the code — and **8k3, done 2026-12-23**: the UEFI tree's run-time data decoded through the module's published review (`UEFIECRuntimeDetail`), the built-in parser's tables taking the review's links to the code, a link opening the image's Code panel at its address — and, as upstream's read model now is, a library type the module wrote counted for its level, an own type withdrawn as a library's saying which, what no group holds keeping an EC review partial (`CodeNodes.ungrouped`, `AnalysisStats.ungrouped`; undefined, never empty, in nodes an earlier index kept), and an index object that does not decode saying why — and a node shown with no ASM/C switch, its bytes the dump's zones, each datum by its name, and its names explaining themselves); the description, the library; revisions, new marks, the code diff, the review readiness bar. Brought level with upstream `3353d9c4` on 2026-12-23 (`GAPS.md` G146): the line diff bounded, the GPIO pin's row, a record row kept across a revision, a line of another function arriving with its own comparison, the call tree of functions alone; then with `1d24671e` on 2026-12-25 (`GAPS.md` G158): the dock's commands on the panel in front, a register or a stack slot no use of memory, who published a revision, a new revision opening where the reader is, a module's dependency expression going with its code, of two analyses the last asked for shown. Left: the New marks and a function's comparison following a Code panel to another tab or window, and the zoom fitted to the code. | each part's upstream tests |
| 9 | G142 | **Annotations on code**: an annotation on a function, an instruction or a record of the code, its card with the Code badge, a double click opening the panel there, the panel's own marks. The code place is an optional field of an annotation, so `WORKSPACE_VERSION` does not change. | an annotation on code is kept and restored; a workspace and a project written before the stage still read — **9a, done 2026-12-23**: the model, kept and shared, its card with the Code badge, a double click opening the panel at the place, the names followed through renames; the annotations are kept by the app, not by a workspace or a project, so neither changes, and what was kept before the stage reads as before. **9b, done 2026-12-23**: the code pane's Add Annotation… and Open Annotation on a function and an instruction, the note kept in the dump the panel was opened over, and the panel's own marks — beside the name, at the end of the instruction's row, heading the C. **9c, done 2026-12-23** (upstream's `6355915d`): an annotation on a record of the code — its row's Add Annotation… and Open Annotation, its mark, the notes heading its C, a double click opening the panel at it — kept by the record's kind and name in an added optional field, so what an earlier build kept reads as before; the agent's `function`/`address` form comes with G143 |
| 10 | G143 | **The agent's tools**: `code_query`, `code_modules`, `open_code` (`AgentDocuments` `CodeReadings`, `AgentCodeTools`); the registries `library_registry`, `guid_registry`, `register_registry` (`CodeReadings`, `+Guids`, `+Registers`); `ghidra_*` and `code_catalog`, `code_catalog_link` relayed to `/ghidra/v1` from the main process (`GhidraRemote`), with upstream's definitions, schemas and texts (`GhidraTools*`), the host's work staying on the server; the review kit offered as prompts and resources; the annotation's code form in `annotate`; the dump's catalogue origin sent with `ghidra_create` (`GhidraCatalogOrigin`, `GhidraNodeOpen`, `UEFICatalogWalk`, `UEFINode.fileTypeName`), taken at the head of the port that does it. `GhidraHost`'s server-only files are listed in `notApplicable` then. (`find_used`'s `code` kind and `open_panel`'s `code` are usage statistics, not agent tools, and were done with the Find bar over the code and Open with Code.) Each substep is ticked off in "Stage 10, step by step" below. | the Electron + relay end-to-end run against a real server; every stage-10 tool served listed as upstream's golden tool list has it (`agentToolList.test.ts`) |
| 11 | G145 | **The Analysis Server tab** (the owner's decision, 2026-12-23: after stage 10): the server's catalogue as a tree — board, firmware, module — read through `CatalogClient` over `GhidraRemote.catalog`, redrawn in place when the change feed says the catalogue changed; the card of the chosen node with a module's description; **Open with Code** opening a module's code read-only without a dump; **Window ▸ Analysis Server**, the cloud's click opening it, the tab kept with the session. **11a, done 2026-12-25**: the tab, its connection's line and its tree, opened by the menu and by the cloud, read on opening and again after a failure (`src/ui/analysisServer/`, `catalogClient.ts`). **11b, done 2026-12-25**: read again in place when the feed says so (`StoreMirror.catalogueMayHaveChanged`, the shell's `codeAnalysis:catalogue`, `AnalysisServerController`). **11c, done 2026-12-25**: the card of the chosen node, with a module's description and whether its code opens (`CatalogNodeCard`, `catalogModuleOpening.ts`, `CodeDescriptionReader`). **11d, done 2026-12-25**: the tab under the workspace's shell with no file slots (`AppShell`'s `tab`, `src/ui/shell/panelTab.ts`; `startShellTab`), its panels asked about when it closes and when the app or the project does (`tabsWithPanels`, `desktop/windows.cjs`). **11e, done 2026-12-25**: **Open with Code** in the tab's dock, read-only and with no dump (`openCatalogModule`, `openCatalogueCode`, `PaneState.fromCatalogue`), the pane's commands going to the panel in front (`panelTabEntries`). **11f, done 2026-12-25**: a panel leaves for a tab of its own or a dump's, read-only and as the catalogue's (`TakenPane`, `PaneState.readOnly`), and such a tab is written nowhere (`isLeftOutOfWorkspace`). **11h, done 2026-12-25**: the agent — the tab's page runs the calls on its panels as a dump's window runs them on its files (`AgentService.role`), a module opened from the catalogue a `part` with no parent in `documents`, its code read and its panel raised; with no panel up the tab is passed over as the window in front (`Runner.holdsReader`, `windowToRun`, `documentsFrontToBack`), and a tab with nothing on screen is numbered none. `compare` refuses there, the tab having no panes. The module is open read-only (`PaneState.readOnly`): nothing an agent, a tool or Update in Parent does writes into it. **11g, done 2026-12-26**: the panels opened from the catalogue come back with the session and with a project — each as its module's SHA-256, its code screen, its bookmarks and whether it was up (`CatalogPanelState`), in the tab's entry of the desktop's structure and of `Project.json` (`codePanels`, `desktop/ownState.cjs`; an added optional field of version 2, with a fixture), nothing of the server beside them. The bytes and the analysis are read again from the store (`restoreCatalogPanel` of `codeAnalysisShell.ts`, `sessionPanels.ts`): at hand, the panel comes back as it was; not at hand, it waits, unasked, for the server to answer and then comes as a pill, and stays in every record meanwhile; its analysis gone, it opens as the module's bytes and keeps its record. A tab of its own showing such code stays out of the session, as 11f has it. **11i, done 2026-12-26**: a tool's controls stand down over a read-only file (`ToolContext.isReadOnly`), a row's (i) and code badge follow the panels' type, one tab for two quick clicks on **Open in New Tab**, a damaged code screen's record read for what is whole in it, the help; G145 closed. The read-only lost over a restart (G162) mended upstream in `043865db` and ported: an untitled document's record says `readOnly` (`UntitledStamp.readOnly`). | upstream's `CatalogClientTests` and the tab's tests (`CatalogAnswerTests` are the server's) |

## Stage 10, step by step

**Done 2026-12-25** (G143 closed): every step below is ticked, and the module map
holds no `later` entry of the stage. The run against a real server that the
stage's definition of done names is G154, the owner's to make.

What the agent's code and Ghidra tools are ported in (G143), each step one
reviewable change. `src/state/agent/agentToolList.test.ts` holds the step's
measure: the stage's tools from upstream's golden tool list
(`ByteRipperTests/AgentToolList.json` at `28f560a1`, copied to
`src/state/agent/fixtures/upstreamCodeTools.json`) — all 72 there, in its
order. Every one the app serves is listed as the golden has it; every one it
does not serve yet is named in the test's `NOT_YET`, which each step shortens.
The golden was last written at `b363e4f7`, and the Ghidra tools' definitions
changed after it (`ff2051dd`, `20207afe`, `b6b7037e`, `a8dd976b`): every entry
not yet served is refreshed from the Swift source at `28f560a1` as it is
ported. Stage 10 takes the agent's and the store's code at `28f560a1` from
step 10f on (at `e45f0c84` before it, which the server runs).

- [x] **10a-1** — `CodeReadings` without the code index: `code_modules` served;
  `code_query` built and tested on the artifact's lists (functions, instructions,
  C with `pattern` and `summary`, uses, strings, symbols, references, POST codes,
  the library block, `live`), read by a module's SHA-256, by an image node of a
  dump or as a Code panel shows it; the golden fixture and its comparison. A call
  made before the page has read the store's index waits for the first read (a
  bounded wait, `readIndex`; again when a mirror comes where there was none),
  and a read that failed is refused as such rather than taken for an empty
  store, and read again by the next call; a request for branches of the page's
  tree lets the one before it go only with its own answer, for both one's paths;
  a row's `label` is the panel's name for the node
  (`nameAfterParent` over the catalogue with the registry's names, in English) —
  done 2026-12-23.
- [x] **10a-2a** — the two faults of 10a-1's `code_query` that kept it from being
  served:
  - *The `c` pattern* is read as ICU reads it (`translateICUPattern`,
    `src/core/codeAnalysis/icuPattern.ts`): ICU's `\w`, `\d`, `\s`, `\b`, `.` and `$`
    are Unicode's and its own, `\h`, `\v`, `\R`, `\Q…\E`, `\x{…}`, `\0ooo`, `\cX`,
    `\U…`, a comment and `(?i)` are translated, a `\p{…}` JavaScript names is kept;
    what ICU refuses (a single `{` or `}`, `\pL`, an unbounded lookbehind) is refused
    in upstream's words; what ICU takes and JavaScript cannot say — an unknown
    letter escape, `[[:…:]]`, `&&`, `--`, a set in a set, inline flags other than
    `i`, possessive quantifiers, atomic groups, `\N{…}`, `\X`, a property JavaScript
    does not name — is refused by name. Checked against `NSRegularExpression`
    itself: `fixtures/icuPatterns.json`, 261 patterns (337 since 10a-2b) and the
    classes' code points. What stays different is not syntax: the engines' Unicode
    versions, and full case folding and closure in ICU (`ß` and `ss`; `\p{ASCII}`
    taking `ſ` and the Kelvin sign). The search runs in a worker of its own
    (`codePattern.worker.ts`), stopped after 10 s, when the call is withdrawn, or
    when the document it reads closes.
  - *`whole` off the page's thread.* A question reads the skeleton and asks for the
    code it needs (`withCode`), 32 functions a read, kept for the module read last:
    strings, symbols and POST codes none; references, instructions and C of one
    function that one; a page of `functions` its own functions (their temporaries);
    a search of the functions, the C and `uses` every one; the model of a module's
    whole code is laid out once. Measured over 4000 functions of 120
    instructions (in vitest, an answer over the bridge in a task of its own): the
    longest block of the page's thread was 4.2–4.9 s on every call before; after,
    43 ms at most, and 259 ms once, laying out the model for the first `uses` —
    done 2026-12-23.
- [x] **10a-2b** — `code_query`'s questions of the code index (`CodeReadings+Index`:
  usages, definition, nodes; `CodeIndexCache`, four indexes by their record), read
  through the Code panel's seam (`CodeIndexSource`), its parts 64 at a time, a
  cancelled call stopping between them. The main process tells a missing record
  — an analysis server older than the index — from any other failure, and says
  either in upstream's words (`agentIndexWords`), the reason in the words a page
  may see; the page is told the words only. Before it was served, the review of
  10a-2a:
  - *The main process's cost.* `ContentStore` keeps the last two roots it parsed
    at a store's root, by digest — kept by root, as the sources are, since the
    shell opens a store for every request — so the reads of one module's functions
    parse its root once; they go when the root's sources are registered again, when
    the mirror's root changes, and after five minutes with no read. "Every" over
    4000 functions, 125 `functions` requests of 32 through the shell's request path
    (the parts already in the mirror), took 14.3 s of the main process (115 ms a
    request, nearly all the root) and takes 0.53 s (22 ms the longest; the root's
    one parse, about 150 ms, is the first read's).
  - *A cancelled call stops reading*: `withCode` looks at the call's signal, and at
    whether the document it reads is still open, before each read; what was read
    stays held.
  - *The code held is the registry's too*: kept by the analyses, the artifact and
    the registry's changes (`registryChanges`), so a change of the registry alone
    reads it again; and let go after five minutes with no question, when every
    document it was asked through has closed, and when other analyses come.
  - *The agent reads English*: what the app's side refuses in the interface's
    language for its panels reaches an agent as upstream's English sentence — the
    skeleton the index's names are read from is refused once, the refusal holding
    the panel's words and the reason alone in English (`RefusalForms`), so an agent
    never waits for a second request; what the page cannot decode gets the same
    beginning. Tested with a Russian interface for the index, the artifact, the
    code and a node's opening.
  - *A page of usages* builds its own items alone, a function's name looked up
    once: 40001 usages over 4001 functions, `limit` 5, took about 770 ms of the
    page's thread a page and take about 24 ms (the first, reading the index, 470 ms).
  - *A pattern*: a back reference to a group that may have captured nothing
    (optional, in an alternative, in a negative lookaround, not closed yet) is
    refused by name — ICU matches nothing there, JavaScript the empty string; the
    empty pattern is refused as ICU refuses it; `^` and `$` quantified are
    translated, made possessive (`^*+`) refused by name, and a quantifier on another
    assertion, on `(?i)` or on a quantifier through a comment (`a+(?#x)?`) refused
    as ICU refuses it; a comment or an empty `\Q\E` says nothing, a quantifier after
    it being what came before's — 160 more cases in the fixture (421 in all), from
    `NSRegularExpression`.
  `code_query` is served, word for word as upstream lists it — done 2026-12-23.
- [x] **10b** — the registries: `library_registry`, `guid_registry`,
  `register_registry`, in `src/state/agent/codeRegistries.ts`.
  - *Where they are read*: through the seam's `registries`, which the main
    process answers from its mirror (`registryGuids`, `registryLibrary`,
    `registryLibraryHistory`, `registryRegisters`), `null`
    where it holds no copy and every refusal in English. A mirror copies the
    library's index alone, so an entry read there has no `history`.
  - *`show: "modules"`* is not served: upstream took it out (`b363e4f7`, the
    owner's decision of 2026-12-23), and `library_registry` is its text and
    arguments at `e45f0c84`.
  - *An entry's review and code* are read by `registryObject`, refused in
    English as the other registry reads are, where the Code panel's `object`
    says it in the interface's language. An `id` or a `chip` that names no file
    is refused as upstream refuses an unknown one ("The registry has no entry
    …", "No register registry for chip …"), never as a store name.
  - *What a client reads after `6815206f`* (`Design/TOOL_CONTRACTS.md` §7.7,
    taken at `e45f0c84`, the server's code): a link is read as the entry or the
    taken-out record it names (`LibraryIndex.standing`, `LibraryView.standing`),
    with that record's name, text, version and code; an index with no entries
    but with `taken_out` is not an empty one, in the whole artifact and in its
    parts; a body's variant is looked for among the entry's and the taken-out
    ones together; a registry index that cannot be fetched fails the mirror's
    sync, a 404 alone being an older server — so at a first connection whose
    registry fails, the modules already copied are not seen until it answers, as
    with upstream's `follow()`; an index that cannot be read is
    `storeUnreadable`, named, and told to a page and an agent in general words
    (its path to the log); a collection stops at an index, a registry history or
    a manifest it cannot read, deleting nothing (`libraryObjects`,
    `manifestsToWrite`). The models read `LibraryIndexEntry.language`,
    `LibraryTakenOut.language` and a revision's `publisher` (`b7ef95a5`, P17),
    and a mirror keeps them. A mirror needs neither the store's form 2 nor its
    new lock: upstream exempts a mirror from both (`isMirror`).
  - *A list builds its page alone*: 20000 entries listed in about 450 ms, of
    which the index's read is 400 ms.
  The three are served, word for word as upstream lists them — done 2026-12-23.
- [x] **10c** — `AgentCodeTools`' `open_code`; a Code panel answered as a document.
  `documents`' text at `e45f0c84` adds "a "part" with no parent is a module whose
  code was opened from the analysis server's catalogue" (`e0dcb3c4`): the
  Analysis Server tab's, taken with it (11h).
  - *The answer comes when the code is there*: a panel's code pane exists with
    the panel, as upstream's does — the one drawing it, or, while the view has
    not drawn it (a panel folded or never raised), one made from the part's
    bytes, which the view takes up when it draws the panel (`codePaneOf`,
    `paneFor`, `drawsCodeScreen`). Then the call waits for the function's code
    (`CodePaneView.readCode`). Each wait ends when the panel closes — refused as
    a document no longer open — or the call is withdrawn (`whileOpen`); a new
    reading that takes the pane first answers it (`adoptReading`, upstream
    `ac11f24a`); a read that fails is refused in upstream's words, the part's
    bytes that cannot be read in the opening's ("Those bytes could not be
    read."). A tab's code screen counts only while the tab shows it — not with
    a comparison open (`tabCodeScreen`, upstream's
    `leaveCodeScreenForComparison`).
  - *Several at once*: two openings of one module asked together are one panel,
    each answered at its own place (`openCodePart` moves the panel to the second
    one's; the call checks it stands there); two modules are two panels; two
    calls by `node` on one dump each read the module's bytes, the firmware
    store answering each ask for bytes by its own id (`readSpaceBytes`).
  - *Where it opens*: in the window holding the dump the call names — the router
    sends it there — over that dump, brought forward with its window; a panel of
    the module already open over the dump is raised and moved, never a second.
  - *The person's place*: the move is a jump, so the place they were reading is
    one Back away; `view` alone moves nothing. Back and Forward walk the code of
    the panel in front even with the keyboard elsewhere, as upstream's
    `focusedCodePane` falls back to it; the toolbar's Back and Forward are told
    when a pane is drawn.
  - Nothing is recorded that Open with Code does not record: no undo step, and
    the workspace keeps the panel as any Code panel.
- [x] **10d** — `annotate`'s code form (`function`, `address`), done 2026-12-24.
  - **The form.** Upstream's `annotateCode` over the code tools: the source
    (`AgentCodeTools.source`), the place (`location`), the module's node in the
    dump — the node given when the document named is the dump, else found in
    the dump's tree — and the bytes where the image is the file's own. The
    person's **Add Annotation…** goes the same way (`addNote(at:)`): the pane no
    longer hands its reading over. The schema and the sentence are upstream's
    golden at `e45f0c84` (`fixtures/upstreamAnnotate.json`); the browser, which
    reads no code analyses, keeps `annotate` without them, so a call with
    `function` is refused as an argument the tool does not take.
  - **The code.** An analysis read as its index holds the functions' places
    and not their code: the place's function is read for it alone
    (`CodeReadings.withCode`) before its instruction and bytes are found.
  - **The site.** The worker finds the node; the page names it as the UEFI
    panel names it, the GUID catalogue's names over the parser's
    (`nameAfterParent` over `wireNodeName`), in the app's language as `label`
    and in English as `agentLabel` — where the tree is, so a question asked of
    another window's tree is named there. `agentLabel` is an added optional
    field: what an earlier build kept still reads and tells an agent `label`,
    and an earlier build reading it passes it by. No version, no migration.
  - **The person's note** on code the panel shows takes the instruction's
    function as the pane drawing the screen has read it (`withPaneCode`, while
    the pane shows that reading), and so does the agent's `annotate` on a Code
    panel: an instruction's address and size do not change with the library
    registry. Nothing else takes the pane's code — `code_query` by the panel
    reads the store under the registry it has now, as by the dump's node, since
    a folded pane keeps the text it read under the one before. A
    function needs no code: its entry, name and size are in the index, and its
    bytes are placed by the size. Only an instruction neither the pane nor the
    store has is refused ("The store cannot give the code of module …"). A
    refusal closes the form and says upstream's one sentence, as upstream's
    form does; what was typed is not kept, as upstream keeps none.
  - **The catalogue's wait.** Naming a site waits for the GUID catalogue up to
    5 s when it is neither in memory nor in the cache and the network does not
    answer (`agentCatalogue`): upstream's own wait, kept.
  - **A node the page cannot name** — its branch not read, the tree changed
    after the worker answered — keeps the worker's name as `label`.
  - **What is kept and told** is the module's name and hash, the function, the
    instruction or the record — nothing of the manifest's `source` (the path
    on the server) and no address of the server.
  - **G149** closed with it: an opening at a place over a Code panel open but
    never drawn keeps the place for the pane that draws it first.
  - Nothing is an undo step, as upstream's `annotate` is none; removing
    annotations in the panel is, as before.
- [x] **10e** — `GhidraRemote` in the main process, and `code_query`'s `live` from it,
  done 2026-12-24.
  - **The client.** `src/core/codeAnalysis/ghidraBackend.ts`: `GhidraRemote` at
    `e45f0c84`, each call at its route with its query (`FormQuery`), body and time
    (600 s by default, 1800 s for a create and the library, 3600 s for a publish,
    its dry run and a release, 20 s for `live`, the kit and the issues), and
    `CurrentGhidraBackend`, which reads the server and the token Settings ▸ Code
    Analysis names at each call. Built into `code-analysis-host.cjs` with the
    rest of the client; the shell holds one (`codeAnalysisShell(...).ghidra`) for
    the main process alone. The calls whose bodies are the request types of the
    tools that build them (`library`, `reportIssue`, `addGuid`, `tickets`,
    `typeProposals`, `typeLibrary`), the catalogue's origin with a create and
    `CompositionsSent` come with those tools (10g–10j); the kit's source and cache with 10k (`kitSource`, `ReviewKitCache`).
  - **The token** stays in the main process, kept by `safeStorage`, and leaves
    it in the `Authorization` header of a request to the server's own address
    alone. The address and the token are changed and read as one
    (`CodeAnalysisLocation.serially`): a call never takes the address of before
    with the token of after. Connect refuses a token no header can carry (a
    control character, or one past Latin-1, after the trimming upstream does),
    and every token read or kept is cut out of whatever is worded
    (`CodeAnalysisLocation.redact`, `withoutSecret`): `RemoteStore`'s
    unreachable, `GhidraRemote`'s failures, the state's reason, the log, an IPC
    refusal. No answer, refusal, log line or IPC message holds it: a canary
    token searched for in all of them, one with a line break kept from before
    among them (`desktop/test/codeAnalysis.test.cjs`).
    A server's refusal is worded the same way and keeps 4 KiB of its words; the
    redaction is linear in the text's length. The token is kept with the
    address it was given for, one value (`keptText`, `keptPair`), and is read
    for that address alone: a crash between keeping the token and keeping the
    address leaves a token no longer the settings' server's, sent nowhere, where
    upstream's two files leave a mixed pair (G151). Settings still shows that a
    token is kept, and offers Remove Token…, whichever address it is for; the
    state is the pair's. Connect with the field left empty uses the token kept
    for the settings' server, or else the one kept for the address typed. A
    token an earlier build kept alone is read as the settings' server's, and
    kept with its address at the next Connect.
  - **The address.** Connect refuses one with an `@` before its path — a user
    and a password, which `fetch` never sends to — or a port that is no number;
    one already kept is worded without them (`withoutCredentials`, a password
    holding `/` or `#` included).
  - **The way to the server** is `node:http`/`node:https` for `/ghidra/v1`
    (`httpTransport`), where the mirror's is `fetch`: `fetch` gives up on an
    answer's headers after 300 s of its own, and a publish may take an hour. The
    deadline is the call's idle time alone; certificates are checked by the
    default rules, the store `fetch` uses too. With `NODE_USE_ENV_PROXY` both take
    the environment's proxy: `fetch` tunnels through it, `node:http` sends a
    plain-`http` request to it whole; neither reads the system's proxy settings.
    **No redirect is followed** — a 3xx is a refusal naming where it points,
    Settings to hold the final address. The mirror's `fetch` follows one within
    the server's origin alone (scheme, host and port the same, at most 20
    steps, as `fetch` follows); one to another origin is refused in the same
    words, which Settings shows through `L()`, and nothing of the request goes
    there (G152). Only 301, 302, 303, 307 and 308 redirect; another 3xx is an
    ordinary refusal. The words name the server's address the target points
    to — the path asked and the query cut off — and do not take it for the
    server's: a captive portal redirects too. The client asks again after its
    pause, as after any refusal; the mirror already copied stays readable, and
    the address put right copies it again.
  - **The server's answers** are bounded (64 MiB for `/ghidra/v1`, a field of
    the request; the mirror's transport 512 MiB), a refusal's
    `error`, `rights` and `code` taken only in their form, `live` decoded
    strictly; their text is passed on as text. `busy` (M13) and
    `publish_running` (P16) come through as the server words them; a 403 names
    the rights lacking (`d73cb273`, `1037b17e`: the server's, nothing the client
    writes).
  - **Nothing is sent twice.** A broken connection or a timeout is not answered
    by a second request; a call that changes something on the server (any method
    but GET) says that its outcome is not known — after a broken connection, a
    timeout, an answer too large, the caller's own cancel (`GhidraCallCancelled`)
    — or, when no connection was made, that it was not sent (`NOT_SENT`). A
    refusal whose words were cut off is a refusal still. A path with a `.` or
    `..` segment (`%2e` too) is not sent, at `/ghidra/v1` or `/cas/v1`.
  - **The calls that wait end** with their caller's signal, with the page that
    asked (its window closed: `callerGone`), when the server or its token
    changes or the token is removed — told before the change, and only when it
    changes something — when the server refuses the token (401; a 403 of the
    mirror's is a right lacking, not the token), and when the client closes;
    each call waits on its own.
  - **`live`.** A page asks `ghidraLive` (and `cancel` for a call the agent
    withdrew); `code_query` answers `live` and `unpublished_writes` from it, and
    leaves both out when it cannot be known.
  - The machine's name goes nowhere in this step: upstream puts it in the
    review kit's prompt (10k, where it is the host name up to its first dot).
- [x] **10f** — the agent service runs tools of its own in the main process
  (`shellService`'s `own`, `serviceTools`, `serviceTool` in
  `src/core/agent/agentHost.ts`; the code-analysis client hands them over as
  `agentTools()`, none until 10g). As upstream's one catalogue has it:
  - **One list.** The pages' tools in their order, the service's own in the
    place of one a page names too, then the rest of its own; no name twice.
    The service's own are listed before any window has described the others,
    and stay when a window describes them again.
  - **Who runs a call.** The service's own run in the main process, a window
    open or not, and never travel to a page. A client's cancel, the client
    going, the switch turned off and the app's close end them as any call
    (the connection's cancel signal, which tells a tool waiting on the server
    at once). The quit lets the calls under way answer first, for at most a
    second, the code-analysis client ending its own with what is known of
    them; and the relay tells a tool call the app took and never answered
    that whether it was carried out is not known — after a crash or the
    switch turned off too — where upstream's relay answers it as one never
    sent (`CLOSED_DURING_CALL_MESSAGE`, `@web-only`).
  - **The same limits.** The answer's bound (96 KiB), the schema's check —
    an argument it does not name refused in upstream's words, a value of the
    wrong form — before the tool runs; a refusal or a cancel made by the
    code-analysis client's file (other classes than the service's) told by its
    name. The statistics by the tool's name, the log as for every call:
    arguments as given, never the answer; nothing secret is an argument.
  - **The person's settings.** The agent turned off closes the endpoint for
    these as for the others. Upstream's "allow edits" bears on the dump edits
    alone (`AgentEditTools.isAllowed`); a Ghidra write is the server's, gated
    by the token's rights, so here too.
  - **The Agent tab** shows these calls as the others: the log and the
    statistics are the service's.
  - **The list follows the account's level** (`50944a32`, `SERVER_ACCOUNTS.md`
    §8; done 2026-12-26, G167): `hello` and `changes` say `agent_tools` —
    `none`, `reading` or `review`, a word not known read as `none`, no word (an
    earlier server) as everything. `accessTools` (`src/core/agent/agentAccess.ts`)
    lists by it: with `review` every tool, below it the tools of reading, with
    the texts of the others naming no tool left out; with no server named what
    reads this PC's own store, and while the server has said nothing yet what
    needs no right. The word is kept in `code-analysis.json` beside a hash of
    whose it is, so the list stands while the server is away and goes with the
    token. A change sends `list_changed` for tools, prompts and resources into
    the sessions that are open; a call to a tool left out is refused in the
    level's words; the review kit is offered with `review` alone.
- [ ] **10g** — `GhidraTools`: the definitions, the reads, the lease and the publish.
  The texts at `e45f0c84`: `ghidra_publish` and `ghidra_done` answer
  `publish_running` after 40 s and go on, the same call joining it, `kept` and
  `kept_in_work`, `unpublished_writes` (`67fd57fa`, `0d24f90e`, `e735e73c`, P16);
  `ghidra_unpublished`'s `publish`, the phase of one that runs (P16);
  `ghidra_publish`'s `.conflict` types given their name back or set aside
  (`e45f0c84`); `ghidra_type_uses` and `ghidra_type_definition` answered from
  extracts, with `opened`, `not_opened`, `unreadable`, `busy` and
  `holders_unknown` (`1992c7cc`, M14). Who published a revision (`b7ef95a5`,
  P17) is the server's, from the token: nothing the client sends. A take of a
  shared type gives the program's own the archive's content (`2c315f0c`), and one
  that cannot have its name back is refused as `set_aside` (`e45f0c84`).
  The texts at `28f560a1` (the definitions and the golden from there,
  `fixtures/upstreamCodeTools.json`): `ghidra_create` and `ghidra_modules` —
  a write saved within ten seconds as a rule, `writes_lost` naming what an
  owner killed outright lost, `ghidra_take` naming each (`b6b7037e`);
  `ghidra_take` refused with `writes_lost` until the session that holds the
  lease takes the module again, its answer's `writes_lost` listing each lost
  write with its place, kind and holder (`b6b7037e`); a done refused after its
  revision was stored names that revision (`GhidraHostError.storedRevision`,
  `b6b7037e`); `ghidra_types`' `other_board` (`ff2051dd`); `ghidra_publish`
  answers `types_came_along` (`PublishAnswer.typesCameAlong`) and keeps an
  own type under a name the archive holds as another board's, `other_board
  <board> <type>` (`ff2051dd`). The host's `take` became `takeForClient`
  (`ff2051dd`): the server's side, nothing the client sends.
  - [x] **10g-1** — the reads (`src/core/codeAnalysis/ghidraTools.ts`, served by
    the agent service in the main process, 10f): `ghidra_modules` (paged under
    80 000 bytes, `busy`), `ghidra_sibling_match`, `ghidra_similar_match`,
    `ghidra_sibling_hint`, `ghidra_type_uses`, `ghidra_functions`,
    `ghidra_gaps`, `ghidra_function` (`c_from`, `c_limit`, `omit`),
    `ghidra_disassembly`, `ghidra_xrefs`, `ghidra_bytes`, `ghidra_data`,
    `ghidra_strings`, `ghidra_description`, `ghidra_interfaces`,
    `ghidra_groups`, `ghidra_records`, `ghidra_unpublished`, `ghidra_profile`,
    `ghidra_type_definition`, `ghidra_types`; the compact answers and `verbose`
    (`GhidraTools+Compact.swift`, the writes' and proposals' forms with them).
    Listed with no server named, a call then refused in upstream's words
    ("this PC"). The server's answer goes to the service as its text, its
    numbers whole (`GhidraValue`, `encodedGhidraValue`: an `Int64` as its digits,
    as `JSONValue` keeps it); its refusal as the tool's words, `code` first; a
    cancel or a client gone breaks the request off (`CancelSource` tells a
    listener). Nothing of this PC or the person goes with a read: the module, the
    call's own arguments and the token, in the header alone; the log holds the
    arguments as for every call, never the answer. An answer past the 96 KiB
    bound is refused whole by the service, as upstream's is, the tools' own
    paging keeping under it (`ghidra_modules`' pages, `ghidra_function`'s
    lines). `publishedModulesTool` is the server's, for its readers: unported.
  - [x] **10g-2** — the lease and the publish: `ghidra_create` by `module`
    (upstream's `GhidraTools.openTool` without the image, replaced in the
    service's list by the app's own by a node, `GhidraNodeOpen`, with 10j-2; by
    image is the server's), with what the registry applied as the module opened, its
    ticket's review and its catalogue (`opened`, `openSummary`,
    `reviewSummary`, `openedCatalog`); `ghidra_take`, naming the agent to the
    board; `ghidra_publish` (`entry_reasons`, `full`, `dry_run`,
    `compactPublish`), `ghidra_done` (`discard`) and `ghidra_forget`. The
    backend's `library` and `tickets` came with them, their bodies the two
    request types' members these tools send (`ghidraRequests.ts`). Nothing is
    asked of the person before a publish, as upstream; the account's rights
    and the lease decide. No call is repeated by the app — after a break, a
    time-out, `publish_running` or a client gone: the agent decides, told what
    is known. The server's answers and refusals come through as it words them
    (`publish_running` and its phase, `kept`, `kept_in_work`,
    `unpublished_writes`, `writes_lost`, a revision stored before a refusal, a
    lease another holds, `other_board`, `set_aside`, `types_came_along`).
    What each sends: the module's SHA-256 in the path; `by=agent` for a
    publish and a done, as upstream; `dry_run=1`, `discard=1`; a publish's
    `entry_reasons` and a take's `agent`, both the call's own arguments; the
    token in the header. Nothing of this PC or the person. From 10g-1's
    review: once the quit has begun a call is refused unrun
    (`CLOSING_MESSAGE`), the connections are ended and given the rest of the
    second to write out what they hold before they are destroyed, and a read of
    a module takes at most 16 MiB (`GHIDRA_READ_BYTES`). A tool's run keeps to one
    server (`GhidraBackend.session`, through `GhidraTools.inOneSession`, so
    every tool has it): a change of the server or its token ends the whole
    run, no later request of it is sent, and the words say what was carried
    out before (the registry's apply of a create, the lease of a take) or that
    it is not known. The server's refusal is kept up to 64 KiB of its words
    (`REFUSAL_BYTES`), the token taken out first, cut at a whole character with
    a note of how long it was.
- [x] **10h** — `GhidraTools`: the writes. A new member of a held enum by
  `ghidra_equate` is refused with `taken_type` (`7902a310`): the server's
  refusal, passed through. At `28f560a1`: `ghidra_type`'s `came_along`, and a
  type of another board, or made of one, refused as `other_board` with its board
  and the way out (`ff2051dd`); `ghidra_sibling_transfer` leaves the computed
  columns out, takes first the shared types a carried item names between two EC
  modules of one board, a copy an earlier carry wrote giving way and one changed
  since a conflict, and leaves another board's shared type behind as
  `other_board` (`a8dd976b`, `ff2051dd`).
  Done 2026-12-25: upstream's `writeTools` whole — the generated writes and
  `ghidra_rename_variable`, `ghidra_comment`, `ghidra_set_interfaces`,
  `ghidra_group`, `ghidra_set_record` — listed word for word as the golden has
  them (`ghidra_sibling_transfer` and `ghidra_type` refreshed from the source at
  `28f560a1`). Every Ghidra tool's arguments are held to its schema before it
  runs, as upstream's `AgentTool` holds them: a key an item does not take or
  lacks refuses the whole call, nothing sent. Besides its arguments a write
  sends `by: "agent"` (`ghidra_rename`, `ghidra_label`,
  `ghidra_function_create`, `ghidra_signature`, `ghidra_code_mode`), the
  function in each of `ghidra_rename_variable`'s items, and an object or list
  sent as its JSON text as the value it spells (`ghidra_set_record`,
  `ghidra_sibling_transfer`'s `pairs`); `ghidra_equate` with `dry_run` asks
  the preview and takes no lease. An integer past ±(2^53 − 1) among a Ghidra
  tool's arguments is refused before anything is sent, named by its place
  (`GhidraTools.refuseInexactIntegers`): the service reads arguments as
  JavaScript numbers; the same number in a field the tool takes as JSON text
  goes whole. A key repeated in such a text keeps its last value here, its
  first upstream.
- [x] **10i** — `GhidraTools`: library, issues, tickets, type proposals, GUIDs,
  the catalogue (`code_catalog`, `code_catalog_link`). A new entry names what it
  calls by what it is, an address taken counting as a call (`a5ec14ab`): the
  server's work, in answers the tools pass through. At `28f560a1`:
  `ghidra_type_propose`'s `description` is one text or an object of type name to
  text, with or without `c`, refused with `change` and when it names no type or
  one not a text (`20207afe`, `GhidraTools+TypeProposals.swift`).
  The first part done 2026-12-25: the library's tools (`ghidra_library`,
  `ghidra_library_cite`, `ghidra_library_apply` with `compactPlan`,
  `ghidra_library_candidate`), the reports (`ghidra_report_issue`,
  `ghidra_issues`, `ghidra_issue_confirm`) and `ghidra_guid_add`, listed word
  for word as the golden has them, unchanged since it was written; and
  `ghidra_ec_reapply`'s description as `1f12efd7` words it, a shorter
  `eflash_data` block growing. What they send is their arguments and nothing
  else: a report is its six fields, the reporter being whoever the server
  knows the token as; no name of the app, the agent or this PC goes with any
  of them. A write to the shared registries is held to upstream's guards
  before anything is sent and never sent twice; a lost answer says its outcome
  is not known. After it the app shows what upstream's does: nothing is read
  again by the call — the mirror, the registries `guid_registry` and
  `library_registry` read and the Code panel follow the store as it changes.
  Compared with upstream by running the same calls through `GhidraTools` of
  `28f560a1`, built in a copy outside the clone (`git archive 28f560a1
  Packages`, an executable target over `GhidraRemote` with a `URLProtocol`
  that records each request and answers from the case) and through the web's
  over a recording transport: the method, the path, the body and the answer
  or the refusal's words the same in every case.
  The second part done 2026-12-25: the review board (`ghidra_tickets`, paged
  as upstream's `AgentPage` pages it, `ghidra_ticket_remark`,
  `ghidra_ticket_reply`, `ghidra_ticket_close`), the shared-definition
  proposals (`ghidra_type_proposals`, `ghidra_type_propose`,
  `ghidra_type_vote`, `ghidra_type_library`) and the catalogue
  (`code_catalog`, `code_catalog_link`). A remark, a reply, a close, a
  proposal and a vote are signed by the `agent` the call gives, the agent's
  own name; the app adds nothing to it. Upstream's names of the form
  "Reviewer · Bench-Mac" come from its review kit's roles, which put the Mac's
  name in the name they tell an agent to use (`AgentService.macName`, with the
  kit, 10k); the server signs nothing from the token but the holder. A type's
  C goes as the text it is, never parsed; a description as one text or an
  object of type name to text (`20207afe`). The catalogue's calls send the
  call's arguments as the agent gave them, `verbose` taken off: nothing of the
  open dump — no file name, path or hash — unless the agent puts it in an
  argument (`dump`, a dump's SHA-256). Every tool's text says "PC" where
  upstream's says "Mac" (`ghidra_issues`, `ghidra_type_vote`), by the
  decision above; `agentToolList.test.ts`'s `PC_FOR_MAC` names each place, and
  nothing else differs from the golden. `ghidra_guid_add` and
  `ghidra_type_library` are listed as writes, as upstream lists them since
  `69dc0ad3` (`GAPS.md` G153, closed). From `69dc0ad3` too, with
  `9c562c5b`'s words on switches in `ghidra_ec_reapply` (its words on gp
  references are `f2eaac86`'s), and with `6400e27f`'s on agreed proposals in
  `ghidra_type_propose`, `ghidra_take` and `ghidra_done` (`kept`,
  `fields_gone` and `proposals_waiting` come through as the server sends
  them): the texts of
  `ghidra_function_create`, `ghidra_ec_reapply` and `ghidra_type`'s `size`
  and `display`; a raw value of `display`'s `none` past 2^53 given as hex text
  (an integer there this app cannot carry is refused with that advice); and
  `switches`, `switches_not_recovered` and a definition's `inline`, which
  come through whole, compact or not. A page's cursor carries this app's own fingerprint of the
  question, as every `AgentPage` here does; its index is upstream's.
- [ ] **10j** — `AgentGhidraTools`, `ghidra_create` by node, and the catalogue
  origin. Every `ghidra_` tool listed whatever the server, through 10f's own
  tools; with no server named a call is refused in upstream's words ("Modules
  are reviewed on an analysis server, and this Mac is connected to none: enter
  the server's address and token in Settings ▸ Code Analysis." — the web's
  machine word as its other texts have it).
  - [x] **10j-1** — the catalogue's walk and the origin a create sends, the
    parts that need no window. `UEFICatalogWalk` (`src/tools/uefi`) names every
    PE32/TE image of a tree by the identity `ghidra_create` gives its bytes,
    with its FFS file's name, type (`nodeFileTypeName`, upstream's
    `UEFINode.fileTypeName`), GUID, path of names and occurrence; an EC image
    alone is an `ec` dump, an EC image in a BIOS flash a find and no entry of
    the composition. `CatalogEntry`, `CatalogComposition` (with its
    fingerprint, and the body `JSONEncoder` writes) and `CatalogFinds` in
    `src/core/codeAnalysis/catalog.ts`, with `CatalogOrigin`.
    `GhidraRemote.openImage` takes the origin: `dump_sha256`, `dump_file` when
    there is one, `dump_cut=1` for an EC image cut from a BIOS dump, and before
    the create the dump's composition in a request of its own
    (`catalog/composition`, 120 s), once per server, dump and walk version and
    process (`compositionsSent`) — a 404 marks it sent, a failure does not, and
    the create goes on either way. A read the server takes by POST — a list or
    read of the board and of the proposals, `code_catalog`, `ghidra_type_library`
    with `bits` alone, a library status or entry, a dry run, a preview — says
    after a break only what broke, never that its outcome is unknown; anything
    else by POST counts as a change. An agent's keys are built into objects from
    their entries, so a type, an entry or a pattern alternative named
    `__proto__` is kept.
  - [x] **10j-2** — `ghidra_create` by node (`GhidraNodeOpen`,
    `AgentGhidraTools`), served in the golden's words, the golden's last
    exception gone. The create is the main process's
    (`src/core/codeAnalysis/ghidraNodeOpen.ts`): the refusals of two ways of
    naming the module first, then the server settled (`GhidraBackend.ready`) —
    with none named, the install refusal every `ghidra_` tool gives, and no
    window asked anything — then the window holding `document` (or the one in
    front) asked an internal call, `ghidra_node_image` (`AgentRouter.internal`,
    `RunnerCall.internal`): never listed, never run for an agent, answered by a
    window only when the service sends it as one, and never told the token or
    the address. The window resolves the document among its own
    (`ghidraNodeImageHere`) and its firmware worker reads, in one turn, the
    node's body as the document holds it then, unsaved edits included, its
    module's name (`GhidraNodeName.moduleName`, an EC image's version string),
    and the dump's SHA-256 and composition (`GhidraCatalogReading`: the tree
    opened as the content search opens it, the ME region left, one reading per
    tree generation; the opening is waited for, and one that fails, or a tree
    changed while it opens, gives no reading and keeps none, so a tree half
    opened is never walked into the shared catalogue). The answer crosses as
    bytes, not bounded by the answer bound, and is held to its form in the main
    process before anything is sent: a module image, and a reading whose dump
    is the one its composition names. An answer, a failure or a progress is
    taken from the window the call was sent to alone; another's is dropped and
    the call goes on waiting. The whole run goes to
    the server it began with (10g-2's session); a window closed, a document
    closed or a call withdrawn while the window reads sends nothing; the
    server's `busy` is its words, and the create is sent once. `document` and
    `dump_file` name the file by its name alone, never a folder's
    (`bareFileName`, checked again in `GhidraRemote.openImage`), an empty name
    left out and the document then named by its id: the server's catalogue is
    read by others, and a folder's name on this PC says nothing about the
    dump. A part, which the window says is one, is named by its whole name —
    the tree's, never a folder's — its `/` and backslash replaced by `-`
    (`documentName`). Upstream sends the label, `folder/name` for one of two like-named
    files. A UI name with half a surrogate pair reads as U+FFFD, as Swift's
    decoding does, and the walk takes two spellings of one name as one name.
- [x] **10k** — the review kit as prompts and resources, done 2026-12-25 at
  upstream `9c562c5b`. The roles and rules the analysis server serves
  (`ReviewKit`) are the agent service's prompts and resources: the lead's role
  `review` a prompt, every file of the kit a resource at
  `byteripper://kit/<path>`, `{{mac}}` filled with this computer's name.
  - **And a tool**, done 2026-12-31 at upstream `530a7f97`:
    `ghidra_review_rules` (`ReviewKitContent.rulesTool`) gives the same texts in
    pages of whole lines, for an agent that has no way to read resources, as a
    subagent of Claude Code. The main process serves it beside the Ghidra tools,
    to the accounts the kit is offered to. The lead's role is told of it where
    the server's text is from before the tool.
  - **The protocol.** `src/core/agent/agentContent.ts` (`AgentContent` and its
    listings, upstream's `AgentContent.swift`); `AgentServer.content`;
    `AgentConnection` answers `prompts/list`, `prompts/get`, `resources/list`,
    `resources/read` and `resources/templates/list` (empty), and declares
    `prompts` and `resources` in both generations' capabilities, only when the
    server has content: a service without it is what it was, `methodNotFound`
    for each. A list carries the modern cache hint, a prompt's text and a
    resource's do not. Unlike upstream's, a read runs under the request's
    signal: the client's `notifications/cancelled`, its going and the app's quit
    end a read of the server under way, unanswered; an answer is held to the
    answer bound as a tool's is; a request made once the app is quitting is
    refused as a call is.
  - **The relay** stands in for the three lists, as upstream's does
    (`RelayStandIn.Lists.all`): declared, answered empty while the app is away,
    and three `list_changed` notices when it comes.
  - **The kit.** `src/core/codeAnalysis/reviewKit.ts`: `ReviewKit`,
    `ReviewKitCache`, `ReviewKitContent` at upstream's code — fetched at most once
    a minute from `kit` and `kit/<path>` (20 s, `ghidra.use`), a file read again
    only when its digest changed, each file and the whole checked against the
    manifest (a digest, UTF-8, the manifest the files make), any path but a
    relative Markdown path refused before anything is read. A fetch that fails
    keeps the copy, and the copy is offered while the server is away; nothing is
    offered, and nothing is an error, while no server is named, the server has no
    kit, or the token has not the right and nothing was kept. Upstream keeps the
    copy when the token is removed or refused, and so does this. As upstream's
    reentrant actor, a question asked while a fetch waits is given the copy there
    is, and waits only when there is none. The copy given is always that of the
    server named when the answer is given: after a fetch the server is asked for
    again. A change of the address or the token, and a read it broke off, let the
    next question fetch at once (`forget`), where upstream's Settings page alone
    fetches again, by `current(force: true)`, as the web's does too (10l). The roles' description says "this PC's" for
    upstream's "this Mac's"; the server's files are served as they are.
  - **On disk** under `userData/Review Kit/<digest>`, one folder per server: the
    first 16 hex digits of the SHA-256 of the server's address without its user
    and password (`CurrentGhidraBackend.kitSource`), so two servers' kits are
    never mixed; upstream keeps one folder. A copy is replaced whole — written
    aside, moved into place (`nodeReviewKitDisk`), the old copy moved back when
    that fails, and what a replace cut short left of the server taken away by its
    next one — and read only when whole; no
    path of it reaches out of its folder (`..`, absolute, a backslash, a drive, a
    Windows device's name, checked by the cache and again by the disk). It holds
    the kit's files and its manifest: no token, no address.
  - **The name** the roles sign with is made in one function of the main process,
    `reviewKitMachineName` in `desktop/codeAnalysis.cjs`: the host name up to its
    first dot (`bench-7` of `bench-7.local` or `bench-7.corp.example`), an
    address (`192.168.1.5`) whole, where
    upstream's is the name the person gave the Mac
    (`Host.current().localizedName`). It goes into the kit's text alone — no log,
    no statistics, no page, no request's header or address. That the name goes
    into the kit's text, and so through the agent to the analysis server, as in
    ByteRipper, is the owner's decision of 2026-12-25.
  - Tests: `reviewKit.test.ts` (upstream's `ReviewKitTests` but the two that read
    the server's skills folder), `agentConnection.test.ts` (upstream's three
    content tests), `relayStandIn.test.cjs` and `relay.test.cjs` (the three lists),
    and `desktop/test/reviewKit.test.cjs` through the real endpoint and relay
    against a loopback server.
- [x] **10l** — Settings ▸ Code Analysis's review agents' block, and the help's
  "A review by an agent" (done 2026-12-25).
  - **The block**, under the status line and above the Display group, as
    upstream's: a disclosure triangle and the bold title **Review agents**, one
    button over both, and
    folded under them the two steps with `claude` and `/mcp__byteripper__review`
    to copy (`CopyableText`, which puts the command alone on the clipboard), and
    the line on what the session does. Folded unless the person opened it before
    (`CodeAnalysisReviewAgentsExpanded`, in `localStorage`). The first step says
    "in a terminal" for upstream's "in Terminal".
  - **When it shows**: `showsReviewAgents` — connected, the last fetch of the kit
    took it, with the role in it. The kit is the main process's: the page asks
    `reviewAgents`, which the shell answers after `current(force: true)` with the
    state at the answer, and with a boolean alone. Asked when the tab is shown and
    on each change of the connection's state or of the heartbeat's doubt, as
    upstream's `refresh` runs on `viewWillAppear` and `didChange`; a newer
    question, or the tab's end, cancels the one that waits, in the shell too. Not
    connected, the block is hidden at once and nothing is asked; while a question
    waits, it stays as it is; the server away (the copy kept), the right lacking
    (403), or an older server's kit without the role hide it. `forget` stays: an
    agent may ask before the tab is ever shown. A forced question waits for a
    fetch under way, a copy there or not, since it reads `fetched` by the answer,
    and fetches for itself when that one ended "again".
  - **The help**: upstream's section copied, "PC" for "Mac" and "in a terminal"
    for "in Terminal", with one paragraph of the web's own on what ByteRipper lets
    the agent do without asking (writes and publishes with the token's rights, whatever
    **Let agents edit open files** says) and the name it signs with.
  - Tests: `codeAnalysisShell.test.ts` (upstream's `testWhenTheReviewAgentsShow`
    and the shell's half of `testTheReviewAgentsShowWhenTheServerGivesTheirRoles`),
    `codeAnalysisTab.test.tsx` (the page's half, and
    `testTheTabFitsTheScreenWithTheReviewAgentsUnfolded` without the height).

## What the browser edition does instead

- A workspace the shell wrote can be opened in the browser (a session or a
  project read there). A Code panel in it opens as its part's bytes, as a panel
  whose artifact is gone does in the shell.
- A UEFI image node offers **Open Body**, as it does today.
- `GAPS.md` §2.1 records the code-analysis client as dropped in the browser;
  the shell's stages are §1.11.
