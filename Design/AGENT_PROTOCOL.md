# The agent protocol — what ByteRipper says to an agent

> The contract both editions keep (`Design/PORT_AGENT.md`; upstream's own is
> `AGENT_PROTOCOL.md` in the macOS repository, which this is a copy of, word
> for word, but for the transport below). The Electron build serves it; the
> browser edition has no agent. A change here is a change to an interface an
> agent may have been told about — say why in the commit.

**Version 1.** Every tool listed here is answered by the Electron build; what an
edition does differently is under "Where this edition differs".

## Where this edition differs

The contract is upstream's, word for word, and the web edition has no tabs: one
window holds two file panes (A and B) and the parts in its dock. Where upstream's
text says *tab*, read *pane of the window*. What follows from that:

- `documents` gives `tab: 1` for every document on screen; `slot` is `A`, `B`,
  `part` or `background`.
- `open_dump` answers `on_screen: true` when a pane already holds the file — told by
  its name, size and modification time, since a file a page is handed has no path.
- `show` opens a background file in a **new window**, as upstream's opens a new
  tab, even with a pane of this one free — the second pane is for a comparison;
  that window shows the place, and the answer is the id the document has there.
  `compare` puts a file in a **free pane** (A first) and **never replaces a file**:
  with both panes taken it refuses in a sentence and the person makes room. `compare` of documents that were never saved opens copies in the two panes
  only when both are free, and says `copies`.
- `close_dump` refuses a document in a pane: "d1 is open in the window; only the
  person closes it."
- A finding on a document with no path leads back by its name, size and date; one
  recorded with a `path` can be opened again from it.
- `me_*` tools take the ME region the analysis read — for a bare ME image, the whole
  file — where upstream asks the descriptor.
- `copy_to_other_pane`: "alone in its tab" reads "alone in the window", and there is no
  read-only destination to refuse — a page edits every document it holds in memory.
- Paths may be Windows paths (`C:\dumps\a.bin`) or start with `~/`; the shell
  expands the home folder.

## Transport

- Newline-delimited JSON-RPC 2.0, one message per line, over a byte stream:
  the relay's stdin and stdout on the client's side; on the app's, a named
  pipe on Windows (`\\.\pipe\ByteRipper-agent-<user>`) and a Unix-domain
  socket elsewhere (`~/Library/Application Support/ByteRipper/agent.sock`,
  mode 0600, on macOS — a development run). `BYTERIPPER_AGENT_SOCKET` moves the
  endpoint, for both ends. The relay is the app's own executable run as Node
  (`ELECTRON_RUN_AS_NODE=1`) over `relay.cjs`.
- Both eras of MCP are served. A request whose `params._meta` carries
  `io.modelcontextprotocol/protocolVersion` is **modern** (`2026-07-28`): it
  must also carry `io.modelcontextprotocol/clientCapabilities`, every result
  carries `resultType: "complete"` and `_meta["io.modelcontextprotocol/serverInfo"]`,
  and `server/discover` and `tools/list` carry `ttlMs: 300000` and
  `cacheScope: "public"`. An `initialize` opens a **legacy** connection
  (`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`); its results carry
  none of those.
- Methods: `initialize`, `server/discover`, `ping`, `tools/list`,
  `tools/call`. Notifications in: `notifications/initialized` (ignored),
  `notifications/cancelled` (the call stops and is never answered). Out:
  `notifications/progress`, only for a request that carried a `progressToken`,
  never decreasing.
- The tool list is fixed while the app runs; `listChanged` is false.

Recorded against: Claude Code 2.1.292 (modern; `RecordedClientTests`).

## Conventions

- **Addresses and sizes are hex strings**, `"0x7F3000"`, in every answer.
  Every address argument takes a hex string or a decimal integer.
- **Ranges are half-open**: `{start, end, length}`, `end` the first byte after.
- **Documents** are named by ids `d1`, `d2`… minted when an agent first sees
  a document and good while it stays open. A tool that takes `document`
  defaults to the focused one.
- **UEFI nodes** are named by their place in the tree, `"0.2.5"` — exact for
  those bytes, meaningless in another dump. Find a node in another dump by
  what it is (`uefi_find`). A part has a tree of its own, with ids that start
  over, so an id belongs to the document it was listed on. A node in an
  answer names the same node in an open part or the part's parent
  (`counterpart` — `{document, node, as}` — and `decoded_in`) where the codec
  keeps the addresses, and says how the file holds it (`encoded`, `compressed`,
  `compressed_in`). A call that names the parent while the focus is on its
  part, or the other way round, carries a `focus_note`, a refusal over a node
  id the document has not got names the one that has it, and a panel's answer
  names its `document`.
- **An argument a tool does not take is refused**, naming what it takes and,
  when it can tell, what was meant (`decoded: true` for `part: "decoded"`):
  a client that drops what it does not know would otherwise send the call on
  without it, and the tool would answer as if it had never been given.
- **Refusals** are tool results with `isError: true` and one sentence saying
  what to do instead. Protocol errors (`-32602` unknown tool or bad params,
  `-32601` unknown method, `-32022` unsupported version) are for malformed
  requests only.
- **Bounds**: an answer is at most 24 KiB; a byte read is at most 4096 bytes.
- **Lists are paged.** A list takes `limit`, a ceiling: a page stops at
  `limit` items or at the item that would take the answer over 24 KiB,
  whichever comes first. Every page ends with `next` — null when nothing is
  left, otherwise a cursor to pass back as `after` — and a page the size cut
  short says `truncated: "size"`. A cursor is good while the documents and
  the question stay the same; after either changed it is refused. Counts and
  totals are of the whole list, whatever the page. An item too large alone is
  shortened by its tool and says `truncated: "item"`; failing that the call is
  refused naming it. An answer that is not a list and is over the bound is not
  sent, and the agent is told to ask for less.
- **English**, whatever language the window speaks.

## Host tools

| Tool | Arguments | Answer |
|---|---|---|
| `documents` | — | `documents[]`: `id`, `name`, `path` (not for an untitled one), `size`, `unsaved_edits`, `read_only`, `tab`, `slot` (`A`, `B`, `part`), `focused`; for a part, `part_of`, `source` (range in the parent), `decoded` (the codec's badge — `LZMA`, `XOR 77`, `Read-only`; absent for a copy) and `keeps_offsets`. A part is a document like any other: every tool that takes `document` reads it in its decoded form from address 0, and `open_panel` and the panel tools act on the part's own tool panel. |
| `focus` | — | `document`, `name`, `caret`, `selection` (range or null), `on_screen` (range), `compared_with` (the other document of a comparison). |
| `read` | `offset`; `length` (default 256, ≤ 4096); `format` `hex`·`ascii`·`utf16le`·`u8`·`u16`·`u32`·`u64`; `endian` `little`·`big` | `document`, `offset`, `length`, `format`; `rows` (hex: `"00001000  4D 5A …  |MZ..|"`), `text`, or `values` (hex strings); `cut_at_end_of_file` when cut. |
| `reveal` | `offset`; `length` (default 0); `select` (default: length > 0) | `document`, `shown` (range), `selected`. A navigation step. |
| `open_panel` | `module` (`fit`, `uefi-structure`, `me-analyzer` — the last part of the module's identifier) | `document`, `module`, `panel`, `was_open`. A navigation step. Refused while a sheet is up. |

## Annotations

| Tool | Arguments | Answer |
|---|---|---|
| `annotate` | `title` (≤ 80 characters); `note` (≤ 600); `document` or `path`; `offset`, `length` (≥ 1, default 1), or `node` (with `node_offset`, `length` for a stretch of it); `related_to` (annotation ids); `reveal` | `id` (`a1`, `a2`… one counter for the app), `path` or `file`, `document` while open, `range`, `node`, `decoded` (`node`, `range`, `codecs`) for a place in decompressed or decoded bytes, `label`, `note`, `related_to`. In a part: kept in the file it came out of — the same bytes through every codec that keeps offsets, else in the part's decoded bytes — with `from_part` (`document`, `range`, `exact`). |
| `remove_annotations` | `ids`, or `document`, or `path`, or `all: true` | `removed[]`; `not_found[]` for ids there were not. Relations to a removed one go with it. |
| `annotations` | `document` or `path` (default: every file); `limit` (50, ≤ 200); `after` | `annotations[]`, oldest first, each as `annotate` answers, `author: "person"` for one made by hand; `total`. Paged (`next`, `after`). |

An annotation belongs to its file, not to a pane: drawn dashed in the agent's
colour (the person's in theirs) over the dump wherever the file is on screen —
in a pane or a part that keeps its addresses, or in the fragment panel of the
decoded bytes it lies in — its title and note shown under the pointer, listed in
the Annotations panel. A file on disk is known by its name, size and date (and
its path, where the shell read it by one), so the annotation is drawn again when
the file is opened; one on a document never saved goes with that document.

## Many dumps

| Tool | Arguments | Answer |
|---|---|---|
| `open_dump` | `path` (absolute or `~/`) | `document`, `on_screen` (true when a tab already has the file, and the id is that tab's), `size`. Read-only, no window; the last eight are kept parsed. A file changed on disk is read again under the same id. |
| `close_dump` | `document` | `closed`. Refuses a document in a tab. |
| `show` | `document`; `offset`, `length` | `document` (on screen), `shown`, `replaces` (the background id it replaced). Opens a new window, or brings forward the pane of this window that has the file. |
| `survey` | `folder` (+ `recursive`) or `paths`; `tool` (one that takes `document`); `arguments`; `group_by` (dotted path, `-1` for the last element); `limit` (20, ≤ 100); `after` | `root`, `files`, `groups_total`, `groups[]` (`value`, `count`, `files` — ten at most; the largest first), `failed[]` (`file`, `error`). A file is named by its path from `root`: the `folder`, or the deepest folder all the `paths` share — one board's dumps are often all `bios.bin`, one to a folder. Links are not resolved, so `paths` spelled two ways keep their whole paths. Progress per file. At most 200 files. Paged (`next`, `after`): a page after the first is cut from the same run, never a new one; a group whose value is too large alone gives the start of its JSON text. |

A background document is answered about by every tool that reads — `read`,
`documents`, the module queries — and refused, with `show` named, by every
tool that shows: `focus`, `reveal`, `open_panel`, panel actions. `annotate` takes
it: the annotation belongs to the file, and is drawn once it is shown.

## Naming a document and a node to the person

A document's `id` and a node's `id` are for tools; the person never needs
them. `documents` gives each document a `label` — the file's name, and where
another open document has the same name, what tells them apart: the folder
for a file opened by path, otherwise its place (`front.bin, A`,
`front.bin, part`, `front.bin, not on screen`) — and every answer with a
`document` carries `document_label` beside it; a refusal names a document as
`label (id)`. Every UEFI node an answer names — in `uefi_tree`, `uefi_node`,
`uefi_find`, `uefi_at`, `uefi_checksums`, `uefi_dmi`, `region_scan`, `refs`, and the
`where` of `diff` and `find_bytes` — has a `label`: its name as the panel's
Name column shows it, and where that name is only a kind (`Unused`,
`Unknown`, `Padding`, `Empty padding`, `Free space`, `Non-UEFI data`, `Raw`,
or its own Type or Subtype), its file addresses — `Unused, 0x668000–0x66A000`
— or, inside a compressed section, the nearest named node: `Raw in
SmbiosDxe`. The label is added after a tool cuts its page, so a tool is given
three quarters of the answer bound.

Upstream also hands out a `link` beside each label —
`byteripper://node?file=<path>&id=<id>` and `byteripper://file?path=<path>` —
which the macOS app opens. The web edition has none: a page is never told the
path of a file it opens, and the shell opens files through the page too.

## UEFI Structure

Queries — answered with the panel open or not, from the pane's shared tree:

| Tool | Arguments | Answer |
|---|---|---|
| `uefi_tree` | `node` (default the top); `depth` 1–3; `limit` (100, ≤ 400 children of `node`); `after` | `image` (summary, at the top) or `node`; `children[]`, each a node summary, with `below[]` past depth 1; `total`. Paged (`next`, `after`). A child whose levels below are too large alone comes without `below`. |
| `uefi_node` | `node` | `node`, `path` (names from the top), `title`, `fields[]` (`label`, `value`, `problem`), `tables[]` (`title`, `columns`, `rows`), `diagnostics[]`. Built as the panel's detail: with the GUID catalogue's name for a file (waited for 5 s at most) and the drivers that read a Lenovo DMI store. |
| `uefi_checksums` | `node` (default: the whole image); `limit`, `after` | `checked`, `wrong`, `fixable`, `nodes[]` (as `uefi_tree`, and `path`, `checksums[]`: `field` — `volume`, `fileHeader`, `fileBody`, `microcode`, `pspDirectory` —, `at`, `at_in: "decompressed"` inside a compressed section, `stored`, `should_be`). The panel's own check, every branch opened. Paged. |
| `uefi_find` | any of `name` (part, any case), `exact`, `guid`, `type` (the Type column); `limit` (50, ≤ 200); `after` | `matches[]` (node summary + `path`), `total`. Opens and decompresses everything once. Paged (`next`, `after`). |
| `uefi_at` | `offset` | `offset`, `chain[]`, outermost first. |
| `uefi_node_data` | `node`; `part` (`body`, `header`, `all`, `decompressed` — a compressed section's buffer); `offset` (0); `length` (256, ≤ 4096); `format`, `endian` as `read` | as `read`, at addresses inside the part; `node`, `part`, `size` (the whole part), `in_compressed`, `file_start` for a node of the file, `source` (`section`, `start`, `end`, `algorithm`, `nested`) for bytes a compressed section decompressed to, `cut_at_end_of_part`. |

A node summary: `id`, `type`, `subtype`, `name`, `guid`, `start`/`end` — or
`in_compressed: true` and `size` for a node inside a decompressed section —
`children` (a count, or `"unread"`), `erased`.

Actions — on the live panel in the document's tab; refused with a pointer to
`open_panel` when it is not open:

| Tool | Arguments | Answer |
|---|---|---|
| `uefi_select` | `node` | `selected` (node summary). Opens the tree down to it, selects it, publishes its zone so the dump scrolls there. A navigation step. |
| `uefi_selection` | — | `selected` (node summary or null); `note` when an ME row is chosen instead. |

## NVRAM variables

Part of the UEFI Structure module, read off the same shared tree, every
container opened:

| Tool | Arguments | Answer |
|---|---|---|
| `variables` | `name` (part, any case), `guid`, `store` (node id), `deleted`; `limit` (80, ≤ 300) | `variables[]` — `name`, `guid`, `size`, `value` (read as its type, or hex up to 32 bytes), `store`, `entry`, `start`/`end` or `in_compressed`, `copies` when over 1, `deleted`; `stores[]` the page's rows are in (`id`, `type`, `name` when it differs, `variables`, `start`/`end`); `total`; `note` when the image has no store. Paged (`next`, `after`). A row too large alone comes without `value`. |
| `variables_compare` | `against` (required); `name`; `limit` (40, ≤ 200); `after` | `only_in_document[]`, `only_in_against[]` (`name`, `guid`, `size`, `value`), `changed[]` (`name`, `guid`, `size`, `against_size`, `differing_bytes`, `runs[]` — half-open offsets into the value, sixteen at most, `runs_total` past that — `value`, `against_value`, `entry`, `against_entry`), `same`, `counts`. Paged as one sequence — `changed`, `only_in_document`, `only_in_against` — `counts` and `same` of the whole. A changed variable too large alone comes without its values. |

A variable is the copy that stands for it: the current one, or for a deleted
variable the copy it was deleted as. The stores read are VSS, VSS2, NVAR, Dell
DVAR and GPNV; EVSA, Apple SysF and flash maps are only in `uefi_tree`.

Two documents are matched by name, GUID and which time the pair is met in tree
order — never by address. `variables_compare` is the one *comparison* so far: a
module question about two documents (`ToolAgentComparison`), for which the app
adds `document` and `against` and hands the module a read host for each.
`survey` runs it with a fixed `against`, comparing a folder with one dump.

## FIT Table

| Tool | Arguments | Answer |
|---|---|---|
| `fit_table` | `entry` (the row's place, 0 the header) | `summary`, `table` (`start`, `end`, `pointer_at`, `pointer`, `checksum`, `checksum_should_be`, `checksum_checked`) or `tables_found_elsewhere`, `rows[]` (`index`, `type`, `address`, `size`, `version`, `row_start`, `points_at`, `target_start`/`target_end`, `cpuids`, `problem`), `backup` (`heading`, `rows`), `problems[]` (`message`, `severity`, `entry`, `offset`, `in_backup`), `address_mapping` when assumed; `entry` (`title`, `fields[]`). |
| `microcode_catalogue` | `cpuid` (first digits); `in_image`; `production_only`; `latest_only`; `limit` (50, ≤ 300); `after` | `files[]` (`path`, `cpuid`, `platforms`, `revision`, `date`, `production`, `size`; with `in_image` also `serves_rows`, `newer_than_installed`), `total`; with `in_image`, `installed[]` (`entry`, `cpuids[]` — `cpuid`, `platforms` — `revision`, `date`, `catalogue`: `latest`, `outdated`, `undecided`, `not_rated`, and `newest_revision`). Intel files of github.com/platomav/CPUMicrocodes, read from their names. Paged (`next`, `after`). |

Read as the panel reads: the table, then again with the branches its rows point
into opened so `points_at` names them. The microcode catalogue's verdict —
whether a newer revision exists — is the panel's alone.

## ME Analyzer

| Tool | Arguments | Answer |
|---|---|---|
| `me_summary` | — | `blocks[]` (`title`, `rows[]` — `label`, `value`, `tone` for a verdict: good, caution, bad). The File System State row adds `basis`: `decided_by` (`reserved_files`, `efs`, `configuration`, `nothing`), `reserved_files`, `efs`, `configuration[]`, `complete` (false when a step that could have raised the state was not taken — an EFS partition that could not be read, or files that could not be named) and `explanation`, the sentence the panel shows as **State basis**. |
| `me_tree` | `node` (a path such as `"2.0.3"`); `limit` (100, ≤ 400 children); `after` | `node` (with `fields[]`) and its `children[]`, or the top groups: `id`, `title`, `subtitle`, `start`/`end`, `children` (a count), `empty`, `problem` (`severity`, `lines`). An MFS or EFS file has no `start`/`end` but `stretches`, a count; as `node` it lists `extents[]` (`start`, `end`, the first 64, in the file's own order) and `extents_note` past them; `total` children. Paged (`next`, `after`). |
| `me_files_compare` | `against` (required); `volume` (`mfs`, `efs`); `name` (substring, any case); `extents`; `limit` (40, ≤ 200); `after` | `counts` (`same`, of those `moved` and `rewritten`; `different`, `only_in_document`, `only_in_against`, `incomplete` when any), `different[]`, `only_in_document[]`, `only_in_against[]`, `incomplete[]`: `volume`, `index` (MFS) or `file_id` (EFS), `name`, `size` (`document`, `against` — the content, without the Integrity table), `differing_bytes` (same length, bytes read), `integrity_differs`, `encrypted` (the file table's flag), `why` for an incomplete one, `extents` (`document`, `against`) when asked. `not_compared[]` (`volume`, `in`, `reason`) for a volume one side could not give files for — its files are then not listed as missing. Paged as one sequence — `different`, `only_in_document`, `only_in_against`, `incomplete` — `counts` of the whole; a file whose extents are too many alone keeps the first 16 per dump and says `document_total` / `against_total`. Reads only. |

The analysis is the pane's (`MEAAnalysisProviding`): one a panel made is used
at once, and one made here is kept for the panels unless the content changed
meanwhile (`ToolReadHost.contentVersion`). Files are named from the firmware
database's file table when the dump needs it and it can be fetched.

`me_files_compare` matches files by what each volume calls them, not by
address: an MFS volume moves its pages to spread the wear, so one machine's
two dumps keep a file in different places. Content is compared without the
Integrity table, which is reported apart — it changes on every write of the
file. The bytes are read through each file's extents, which the engine keeps
(`MFSFile.extents`, `EFSFile.extents`), and checked against the digest the
analysis made of them; bytes that changed since leave the verdict to the two
digests. The comparison is `MEFileComparison` in `MEPresentation`, the value a
panel is to show.

## Edits

Every change to a file goes through one door, whichever tool asks: the
person's edit switch (Settings ▸ Agent, "Let agents edit open files", key
`AgentEditsAllowed`, off after an install) must be on, the document must be in
a tab — a background document is refused with `show` named — and not opened
read-only. The change is one undo step named `Agent: <label>` in the app's own
language, shows red until saved, and is revealed as a navigation step. Nothing
saves.

| Tool | Arguments | Answer |
|---|---|---|
| `write` | `offset`, `bytes` (hex, ≤ 64 KiB), `label` (required, the person's language); `expect` (hex: the bytes that must be there now) | `written[]` (`start`, `end`, `before` — up to 64 bytes, `before_cut`), `undo`, `saved: false`. Overwrites only: past the end is refused. The first 32 writes are listed, and `written_total` counts them when there are more. |
| `copy_to_other_pane` | `offset`, `length`; `document` (the source, one of a tab's two files); `label` (default: Copy to Other Pane) | `from`, `to`, `start`, `end`, `length`, `changed` (bytes that differed), `where` (as `diff`), `undo` (null when nothing differed), `saved: false`. Edit ▸ Copy to Other Pane: the same addresses in the other file, bytes never through the model, no size limit. Refused for a part, a file alone in its tab, a read-only destination, a range past either end. |
| `update_in_parent` | `document` (a part); `overwrite_changed_source`; `update_anyway` | `document`, `parent`, `updated`; when it went back, `written` (the run written into the parent), `source` (the part's bytes there now), `notes` (what the codec says), `undo`, `saved: false`. Nothing new: `updated: false`. Refused, nothing written: not a part; edits switched off; a dialog open in the window; the parent closed; the codec's refusal (length changed, no longer fits compressed); the parent changed while the update was worked out; the source changed in the parent since the part was opened, unless `overwrite_changed_source` — which the agent passes only after the person agreed. The command's own core (`updateInParentQuietly`, after `MainViewController.updateInParentQuietly`), its questions answered by arguments and its alerts handed back as refusals. No read-only parent to refuse: a page edits every document it holds in memory. |
| `uefi_fix_checksum` | `node`, or `all: true` (under `node` when given) | as `write`; with `all`, `fixed[]` (`id`, `name`) and `skipped_compressed`. A volume's, a file's, a microcode's, a PSP or BIOS directory's checksums, by the panel's own repair code; `all` puts a file holding a volume right after the files inside it, in one undo step. Refused inside a compressed section and when already correct. |
| `me_clear` | — | as `write`, and `areas` (the partitions that changed) and `warnings` (what the panel's question warns of: End of Manufacturing, the fTPM keys, a generation never compared with a factory image, settings rebuilt or dropped), and on CSME 11 to 14 what became of the settings files: `intel_cfg` (kept or replaced), `oem_settings` (kept or rebuilt), `dropped`, `unread`, `uncertain`. The panel's Clear ME; its rules are upstream's `Design/ME_CLEANING.md`. Refused, with the panel's reason, when the region is already clean or cannot be cleaned. |
| `me_unlock_descriptor` | — | as `write`, and `rights` (whether the access rights changed), `eom` (`cleared`, `already_off`, `not_found`: the order for EOM on first boot in the ME configuration) and `warnings`. The panel's Unlock FD; its rules are upstream's `Design/ME_STRUCTURES.md`, "Opening the descriptor". Refused, with the panel's reason, when there is nothing to change, without a descriptor at the file's start, and for other generations. |
| `fit_fix_checksum` | — | as `write`. The header's checksum, and the Top Swap backup's copy when it is the same table. Refused when unchecked or correct. |
| `fit_add_microcode` | `path` (from `microcode_catalogue`) | as `write`, and `change` (`added`, or `replaced` with what it `replaced`: `cpuid`, `revision`, `date`), `entry`, `component`, `moved`, `protected_ranges`, `top_swap_backup`. The panel's Add Microcode: a row whose update serves the same processor — extended signature tables counted — is updated in place. Refused when the same update is already in the table, and for the panel's other reasons. |
| `fit_replace_microcode` | `entry`, `path` | as `fit_add_microcode`. Refused too when the new update serves a processor, on a shared platform, that another row's already serves. |
| `fit_remove_microcode` | `entry` | as `write`, and `change: "removed"`, `entry`, `moved`, `erased`, `protected_ranges`, `top_swap_backup`. Refused for the last microcode. |

A module edit is a fourth kind of module tool, `ToolAgentEdit`: the module
returns a `ToolTransaction`, an undo name and what it has to say about the
change (`ToolAgentEdit.Change`), and the app applies it. The microcode edits
are the FIT panel's own (`FITEditor`), so every check the panel makes is made
for an agent too; the file comes from the panel's catalogue source. Should
the document change while the module works the edit out, nothing is written
and the agent is told to ask again.

## Byte comparison

| Tool | Arguments | Answer |
|---|---|---|
| `diff` | `against` (required); `offset` (0), `end` (the shorter file's end); `merge_gap` (16; at most this many matching bytes between two runs make one); `structure` (`auto`, `none`); `summary`; `limit` (100, ≤ 1000); `after` | `range`, `sizes`, `totals` (`runs`, `differing_bytes` — the whole range, whatever the page), `tail` (`in`, `start`, `end`) and `truncated_at` when the sizes differ, then `runs[]` (`start`, `end`, `length`, `differing_bytes`, `where[]`) and `next` — or with `summary`, `areas[]` (`kind`, `id`, `name`, `start`, `end`, `differing_bytes`, `runs`, and an `outside` entry for bytes in no area). Reads only. |
| `compare` | `against` (required) | `a`, `b` (on-screen ids), `names`, `was_shown`. A pair already shown is brought forward; a document alone in its tab (slot A, no B) gets the other as B; otherwise both open in a new tab. Refused for a document with unsaved edits that would have to be opened again from disk. |
| `reveal_diff` | `direction` (`next`, `previous`); `from` (default the caret) | `start`, `end`, `length`, `found` — or `found: false`. Both carets land on the difference, as the window's arrows land, by the person's grouping gap; a navigation step. Only on a pair `compare` (or the person) set up. |

The comparison is the window's own (`DiffEngine`): absolute offsets, never
aligned. `where` comes from the tool-modules' `ToolAgentLocator`s: each says
which of its areas a range is in and its deepest node covering the range whole,
and the finest that answers wins — ME partitions and files inside the ME
region, the UEFI tree elsewhere. An MFS or EFS file has no one range; a run
is placed at it when it is the only file whose stored bytes the run touches
and the run stays inside the file's partition — a run over chunks of two
files is placed at the partition. A run across a node boundary is placed at the
node holding both sides, never split. The summary's areas are the coarsest
locator's — regions, the BIOS region's volumes — with any a finer one divides
replaced by the finer ones and the stretches between them kept under the
coarse name. The cursor carries a fingerprint of both documents' content
versions, the range and `merge_gap`; a page asked for after any changed is
refused.

## Search and parts

| Tool | Arguments | Answer |
|---|---|---|
| `find_bytes` | `text` (with `encoding` `ascii`·`utf16le`·`both`, default both; `ignore_case`) or `hex` (pairs, `??` for any byte); `overlapping` (default true, as the find bar counts); `offset`, `end` (not with `node`); `node` (an id, or `root`); `context` (≤ 64); `limit` (100, ≤ 1000); `after` | Without `node`, the document as stored: `document`, `range`, `total`, `matches[]` (`start`, `end`, `encoding`, `where[]`, `preview` with `hex`, `text`, `before`), `next`, `truncated`. With `node`, what the tree holds at and under it — every compressed section decompressed (nested too), a BIOS Guard update assembled, an encoded LENV block decoded; compressed streams and encoded blocks as stored and an ME region not searched: `node` (summary, or `root`), `total`, `searched`, `buffers`, `unread[]`, `matches[]` in tree order (`encoding`, `node`, `node_offset`, `volume`, `volume_offset`, `start`/`end` — or `in_compressed`, `section`, `buffer_start`/`buffer_end` — `decoded`, `preview`). The UEFI panel's Contents search; the same search again is answered from the last. Reads only. |
| `refs` | `guid`, or `address` (with `relative_to` `file`·`region`, `forms` of `bus`·`file`·`region`, default all); `scope` `all`·`raw`·`compressed`; `limit` (50, ≤ 200, on files); `after` | `document`, `scope`, `guid` or `forms` (each form's bytes; `bus64` too), `skipped_forms`, `total` (hits), `files` (groups), `refs[]`: `file` (or `node` for a hit in no FFS file), `name`, `guid`, `type`, `in_compressed`, `hits[]` (`form`, `section`, `section_offset`, `file_start` or `node_start` + `in_compressed`, `node` when deeper), `hits_total` past 20. Bus form: the BIOS region's end at 0x100000000. A hit inside a longer form's hit is left out; a form under 0x100 is skipped. |
| `uefi_dmi` | — | `areas[]`: the DMI areas the DMI button of the UEFI Structure panel goes to — Lenovo DMI store, GPNV store, Acer DMI — each as `uefi_tree`, with `size`, `path` and the panel's `title`, `fields`, `tables`; `total`; `note`. Every container in the file opened, no compressed section. The `note` says that the parser finds an area only by its checks for the layouts it knows, so an area not found is not an area absent. |
| `region_scan` | `node` (default: the BIOS region); `kinds` (Type or Subtype, default `Padding`, `Raw`); `min_size` (0x100); `limit` (50, ≤ 200); `after` | `total`, `under`, `nodes[]`: as `uefi_tree` (`node` for `id`), `size`, `inner` (a child covering it whole), `class` (`empty` ≥ 99 % 0x00/0xFF, `text` ≥ 50 % of the rest in strings, `code` by x86-64 markers or `MZ`, else `data`), `fill`, `first_nonfill`, `last_nonfill`, `strings[]` (≤ 5: `at`, `text` ≤ 64, `encoding`), `redacted` — no strings for an area named MSDM, Password or Key. A node its children divide gives way to them. |
| `open_part` | `offset`, `length` — or `node` with `part` (`all`, `body`, `decompressed` — what a compressed section decompresses to, `decoded` — a Lenovo LENV block or one of its entries with the XOR removed); `name` | `document` (the part's id), `parent`, `name`, `source` (the parent's bytes it is linked to), `size`; with `node`, `node`, `part` and `in_compressed`; `hint` for a LENV block opened encoded; `reused: true` when the part was already open and its panel was raised instead; `tool_panel` (the part's panel, null when none, with `next` saying how to open one). |

`find_bytes` is the find bar's engine (`SearchEngine.matches`), given holes
and overlapping matches; a match across two reads is found once. The file is
searched as stored: a node inside a compressed section, or a compressed
section itself, is searched in what the tree decompressed it to, never
decompressed again. `where` is placed by the locators as `diff` places a run; a match in an area named MSDM, Password or Key gets `redacted: true` instead of a `preview`;
in a buffer, it is the deepest node under the one searched. `open_part` opens
as Open Zone (a range) and the UEFI panel's Open (a node) do: a fragment
panel over the parent's tab, linked, its edits going back with Update in
Parent — a decompressed node's compressed again. It is the route to look
into a node, compressed or not: the same window, the parent showing behind.
The web edition has no tabs, so it is the only one. `compare` of a part, which
has no file, opens copies in a new tab and says `copies`.
