# Code Analyses and the Analysis Server

> A code analysis is what Ghidra found in one PEI or DXE module, or in the firmware of an EC controller — its functions, instructions and decompiled C, and the names a review gave them. The analyses are kept on an analysis server, shared by every PC connected to it.

@covers settings.code-analysis
@covers settings.code-analysis.server
@covers toolbar.server
@covers window.analysis-server
@covers menu.window.analysis-server
@covers window.analysis-server.settings
@covers window.analysis-server.row-menu
@covers window.analysis-server.card
@covers window.analysis-server.card.open
@covers agent.review-kit
@covers settings.code-analysis.review-agents
@covers settings.code-analysis.readiness
@covers settings.code-analysis.new-marks
@covers panel.uefi.module-origin
@covers panel.uefi.module-summary
@covers panel.uefi.open-with-code

An analysis is made on an analysis server, with the Ghidra installed there; ByteRipper itself does not analyse modules. It reads the stored result: a module of a UEFI tree with a stored analysis carries a code badge. The badge stands after the name of the module's file, collapsed or expanded, and the section that holds the module's image carries it too. A row that holds the files of further modules, such as a volume or a compressed section, carries no badge, collapsed or expanded: the circle stands only on a module's own rows. An analysis is keyed by the module's bytes, not by the dump, so the same module in another dump carries the same badge.

The badge is a circle that shows how far the module's review has got. An empty circle is Ghidra's automatic analysis alone: the module has not been reviewed yet. A published analysis that holds only what was filled in automatically, the links to the registry of library functions and the signatures of the UEFI pass, is still an empty circle: no function is reviewed in full, and the module has neither a description nor an origin. A half-filled circle is a review that is not finished: some function is below the full level, the module has no description, or the review has not yet recorded what the module installs, looks up or waits for. A filled circle is a finished review: every function is reviewed in full, linked to the registry of library functions or has no body, the module is described, and its PPIs or protocols are recorded. An analysis published before the review levels were counted shows a half-filled circle until it is published again. A row that stands for several analysed modules shows the badge of the least reviewed one.

After the circle, a reviewed module carries a short word in a coloured frame: whose code the module is, as its review established it. **EDK2** is code that matches EDK2, the open reference code; **EDK2\*** is an EDK2 module with the firmware vendor's changes; **AMD** is AGESA, AMD's platform code; **Intel** is FSP or Intel's reference code; a vendor's name, such as **Insyde** or **Lenovo**, is the firmware vendor's own code. A solid frame on a light background means the origin was established: the code was compared with the source, or the origin is named in the module's own bytes. A dashed frame with paler text means it was inferred from strings, interfaces or the libraries the module links in. A module whose origin the review could not determine, or does not state, has no word. The word stands only on the module's file, collapsed or expanded, not on the section with its image. The Code panel shows the circle and the word before the module's name in its title.

A module whose review wrote a description carries a third mark after the word: **(i)**. Clicking it shows the description's summary, the paragraph that says in a few sentences what the module is and what it is for, so the module can be understood without opening it or its code.

## EC firmware

The firmware of an ITE EC controller with an NDS32 core, such as `ITE8380-EC-V0.00`, is a module as well. Its row in the UEFI tree carries the code badge as a PE32 or TE image does. The module is the image itself, up to where its code ends, not the whole block: the erased bytes after it and the controller's run-time data are not part of it. One byte of the image, which the controller rewrites in its own flash memory, does not count towards the module's identity. A copy of the firmware in a BIOS update and a dump read from the controller's chip therefore carry the same badge.

## Opening a module with its analysis

**Open with Code** opens a module whose bytes have a stored analysis as a [[topic:fragments|fragment panel]], named after the module and the image's format, such as `SecCore ▸ PE32` or `S3RestoreAcpiPei ▸ TE`; the panel of EC firmware is named after the module its review named, followed by `EC`. The item is in the menu of the module's image — its TE or PE32 section, or the EC image — and a double click on that row opens the panel as well; the module's file carries the badge too, and its tooltip points to the image. Such an image offers no item to open its body; saving the body still extracts the module. **Open with Code** also stands under the summary that **(i)** shows, and under the list of an EC image's **(i)** when the image has an analysis.

The panel shows the module's bytes, and its header and its pill in the dock carry the **Code** badge. The bytes are a snapshot of the module as it was analysed: changes made in the panel are not written back to the dump, and **Update in Parent** refuses them. To change the module, edit the dump and have the module analysed again. Moved to another tab or window, the panel arrives there as a Code panel. Put on a pane of a tab, it becomes the tab's first pane; a file beside it without unsaved changes is closed. The panel is reopened with the workspace. When its analysis cannot be read, the panel opens with the module's bytes and without the **Code** badge, and the warning after the launch names it; the panel stays saved, and the next launch tries again.

## Where the analyses are kept

The analyses are made and kept on an analysis server. Every PC connected to the same server reads the same analyses, so a module reviewed once is available to all of them. The server is chosen in **Settings ▸ Code Analysis**:

- **ByteRipper server** — the server ByteRipper comes with. It needs only a token, which is made on the server's site, in your account there.
- **Your own server** — `byteripper-server`, a program running on a machine in your network. It needs its address and a token.

What is shown depends on the token:

- **With a token** — ByteRipper connects to the server and shows its analyses.
- **Without a token** — only the analyses already read from the server and copied to this PC are shown. A PC that has never been connected to a server has none.

## Readiness circle and New marks

Two switches at the bottom of **Settings ▸ Code Analysis** change how analyses are marked on screen. They change nothing in the analyses themselves and take effect at once, in the panels already open.

- **Show how far a module's review has got** — on, the UEFI tree shows the readiness circle described above. Off, no readiness circle is shown anywhere, neither in the tree nor in the Code panel's title. The module's file then carries no code badge; the section with the module's image carries a plain code mark, the same for every review state. The origin word and **(i)** stay.
- **Mark what a new revision changed as New** — on, the Code panel marks the functions and the description that a newer revision changed, as described on [[topic:code-panel|Code Panel]]. Off, nothing is marked and no explanation of a change is shown above the code: every change counts as read as soon as it is on screen, and the marks already shown are removed. When the switch is turned on again, only changes that arrive after that are marked; the revisions received while it was off are not marked afterwards.

## Connecting to a server

To connect to the ByteRipper server, in **Settings ▸ Code Analysis**:

1. Select **ByteRipper server**.
2. Click **Get Token…**. The server's site opens in the browser. Sign in, make a token and copy it.
3. Enter the token and click **Connect**.

Each server keeps its own token on this PC, and the address of your own server is kept too, so switching between the two servers requires nothing to be entered again. An address and a token entered in an earlier version of ByteRipper stay in use as **Your own server**.

## Setting up your own server

The server is set up once, on the machine that runs it, in a terminal:

1. `byteripper-server token add --name admin --rights admin` makes the server's admin token and prints it once. The server keeps only its hash, and it does not start without one.
2. `byteripper-server token add --name <pc-name> --preset app` makes the token of one PC: every PC, and every script that reads the server, has a token of its own. The secret is printed once and kept nowhere.
3. `byteripper-server --listen 127.0.0.1:8765 --listen 100.64.0.7:8765` starts the server on the addresses given: the machine's own loopback address for programs on the server itself, and the private-network address for the other computers.

Every address the server listens on, its own loopback included, requires a token. The address is usually the server's address in a private network such as Tailscale, which also encrypts the connection.

On each PC, in **Settings ▸ Code Analysis**:

1. Select **Your own server** and enter the address as `http://host:port` and the token made for this PC. A name with a dot, such as `server.example.com`, needs `https://`. The token is kept for this address only: after the address is changed, enter a token again.
2. Click **Connect**.

While a token is kept, the tab shows **Kept on this PC** in place of the token field. **Remove Token…** deletes the token of the selected server and disconnects from it; the address and the analyses already copied to this PC stay. To replace a token, remove it and enter the new one.

The line below the fields says whether the server is reached. A token the server refuses is reported as that, not as an unreachable server; a refusal names the rights the token lacks. The token is kept on this PC encrypted by the operating system, for the current user only, and is not shown again; where the system offers no encryption, no token can be kept, and the tab says so. When the server cannot be reached, the line says so, and the connection is retried by itself.

## The server's state in the toolbar

While a server is connected, the toolbar shows the state of the server after the help button. The server sends a short signal every 5 seconds, and the app watches for it. A grey cloud means the signal arrives. An amber cloud with an exclamation mark, in bold lines, means the signal is late, by about 8 seconds: nothing has failed yet. A red cloud with a cross means the connection is lost: no signal for about 20 seconds, no network on this PC, or a server that does not answer or refuses this PC's token; the pointer over it gives the reason. While the app is connecting, the cloud pulses. A server of an earlier version sends no signal: the cloud stays amber while it answers, and the app learns of a lost connection only when a request fails, which can take up to a minute. Without a token, there is no such icon. A click on the cloud opens the **Analysis Server** tab: the state of the connection, the way to **Settings ▸ Code Analysis**, where the server and its token are set, and the server's catalogue.

## The Analysis Server tab

The tab is available once a token is entered in **Settings ▸ Code Analysis**. **Window ▸ Analysis Server**, or a click on the server's cloud in the toolbar, opens a tab with the server's catalogue: which boards and firmware the server has reviewed modules of. The line at the top shows whether the server is reachable: a green tick while it answers, a red cross while it does not, the reason after it. The gear at the end of the line opens **Settings ▸ Code Analysis**. While the server cannot be reached, the tab shows the reason in place of the catalogue.

The catalogue is a tree. The top level is the board: by its name, or by the board and the model where firmware for one board differs between models. Under a board are its firmware, named by the version; a firmware whose version is not known is named **BIOS dump** or **EC dump**. The number after a firmware is the number of its modules. **Unknown**, the last node, holds the published modules not yet tied to any board, and is there only while it holds one.

The right side shows a card for the node selected in the tree. A board's card gives the board, its model where the board's firmware differ between models, the devices its dumps were read from where they are known, and its firmware. A firmware's card gives its board, version, kind, the chip of an EC firmware, and how many of its modules are fully reviewed, partly reviewed or have Ghidra's analysis only. A module's card gives how far its review has got, its kind, revision and SHA-256, the firmware the catalogue lists it under, and its whole description; **Open with Code** on the card opens its code.

The modules of a firmware are read from the server when the firmware is expanded. Each module carries the readiness circle after its name. A double click on a module opens its code in a panel over the catalogue, as **Open with Code** on its card does; the panel folds into the dock, closes and moves to a tab of its own as a [[topic:fragments|fragment panel]] does. A right click on a row offers **Copy Name**, and on a module also **Open with Code**. No dump is needed: the code and the module's bytes are read from the server. The ByteRipper server does not give out modules, so there a double click on a module opens nothing, and neither the card nor the menu has **Open with Code**. The code of such a module opens from a dump that contains it, as described above. A module the server holds no bytes of, analysed before the server began keeping them, opens only from a dump that contains it, as described above. The tree follows the server by itself: a module published, a link or a description changed in the server's console shows within a second or so, with the open branches and the selected node kept. A catalogue that could not be read is read again by itself while the connection holds.

The tab, and the code panels open in it, are kept in the [[topic:workspace|workspace]] and in a [[topic:projects|project]]. A panel whose module has not been copied to this PC reopens once ByteRipper is connected to the server. Code moved to a tab of its own is not kept. A connected [[topic:agent|agent]] can read the code open in these panels and bring a panel to the front.

## A review by an agent

When the analysis server also hosts Ghidra, an agent connected to ByteRipper (see [[topic:agent|Working with an Agent]]) can review a module there: it opens the module from a PE32 or TE image node of the UEFI tree, or from the node of an EC image, names functions, variables and types, writes comments, and publishes the result. Each publication is a new revision of the module's analysis, and every PC that reads the server shows it. The project in Ghidra stays on the server, so a review can be continued later, by the agent or by a person. An agent running on the server's own computer connects to `byteripper-server` directly, through the server's local connection, not through ByteRipper.

The server also gives an agent its role and the rules of a review. ByteRipper connected to such a server offers its agents a prompt — in Claude Code, the command `/mcp__byteripper__review` — and the rules as MCP resources. While ByteRipper is connected to such a server with a token that may use Ghidra, **Settings ▸ Code Analysis** shows how to start a review: under **Review agents**, choose the program the agents run in from the **Client:** menu, then type the command or send the message shown below it in a session of that program, and say which module to review. The agent service must be switched on and ByteRipper added to the program, as **Settings ▸ Agent** shows. The command works only once the program has connected to ByteRipper; before that it is unknown. For a program that is not in the menu, choose **Other Client**: its agent must be able to read MCP resources and to start agents of its own.

One session can review any number of modules, UEFI modules and EC firmware alike. It gives each module to a separate agent that it starts itself, checks the result against the code, has the faults corrected and reports the outcome. The server's console shows these agents under the name of this PC. The role and the rules are the server's own, of the same version as its tools, and nothing has to be installed on this PC for them. ByteRipper keeps the last copy it received and offers it while the server cannot be reached. Without a token, they are not offered. A tree of EDK2 sources, which the review of a UEFI module cites, is not part of them: the session asks for it to be cloned once.

ByteRipper does not ask before such an agent acts. The agent writes to the module's project in Ghidra on the server and publishes revisions, remarks and votes with the rights of this PC's token; **Let agents edit open files** does not apply here, as it concerns the open files only. The role has the agent sign its remarks, replies and votes with the network name of this PC.

When one of the server's tools gives a wrong answer or fails, the agent reports it to the server: the call, what came back and what was expected. The server keeps these reports, and its administrator reads them in the server's console, on the **Server Issues** page, and resolves each with an answer: what was fixed and in which version, or why nothing changes. The agents of the PC that sent a report read the answers and act on them. A report changes nothing in any module.

When reviews are checked, the server keeps a review board. A verifying agent writes what it finds wrong in a module's review as a remark on the module's ticket — each module has one ticket — with its severity and the place in the code. The agent that reviews the module reads the remarks, answers or fixes them, and says so in the remark's thread. Another verifying agent, not the one that took the module into work, marks each remark verified and closes the ticket. While a remark is open, the module's review is not closed, and a new remark opens a closed module again. The administrator reads the tickets with their threads in the server's console, on the **Review Tickets** page, and may set any status there.

The types a review defines are shared with the modules reviewed after it. A publish whose type differs from the shared one in more than an addition — a new enum member, a comment, a real name where the shared one had a placeholder, fields where the shared one had only unnamed bytes — is refused, and nothing is written. Which definition is right is not decided by the agent that publishes. In the server's console, on the **Activity** page, each module in **Modules in work** has a button that shows what its publish would replace. For a shared type, the module's definition stands beside the shared one, with the module that wrote the shared one. For an entry of the library registry, each field the review changes stands as the entry has it and as the module would make it, with the module and revision that wrote the entry; the reason for the change is required, and the entry's history keeps it. **Publish, replacing them** publishes the module on behalf of the agent that holds it: its definitions become the shared ones, as the next version of the shared types, and its review becomes the next version of each entry. The programs of other modules do not change.

Agents may also agree on a replacement of a shared definition among themselves — a shared type or an entry of the library registry. The agent that holds the module proposes its definition and gives the evidence from the code. The proposal keeps both versions: for a type, the module's definition and the shared one; for a registry entry, each field the module's review changes, as the entry has it and as the module would make it. Every agent counts the same, whether it works on the server or through ByteRipper on another PC; agents are told apart by the name they vote under. When two other agents agree and none objects, the module's next publish replaces the shared type as the next version of the shared types, and the registry entry as its next version, with the proposal's reason in the entry's history — provided nothing has changed on either side since the vote. The modules that wrote the replaced definitions, and every module whose review uses them, then get a remark on their tickets, so that their reviews are checked again. The proposals and their votes are listed on the **Review Tickets** page; there the administrator agrees to or rejects any proposal, regardless of the votes.

The server keeps a catalogue of what it has reviewed, arranged by board. In the server's console, on the **Catalogue** page, each board lists its firmware and each firmware its modules, each module with its review circle, as in the UEFI Structure tree. A firmware is named by its version, or "BIOS dump" or "EC dump" when no version is known; a board is shown with a model in brackets only where its models' firmware differs. A firmware is listed once a module of it is published. A module is tied to a board through the dump it was made from. The administrator describes the dump on the **Documents** page, when adding it or later: the board is required, and the vendor, model, version and chip may stay empty until they are known. If the administrator leaves them empty, the reviewing agent fills them in, from the dump itself or from what the person tells it. Dumps whose modules are all the same are one firmware, whatever model they were read from. A dump whose modules differ from the board's other firmware, with nothing named that tells it apart, is marked **Not identified** until its version or model is given. Two firmware images with the same model and version but different modules are marked **Conflict**: one of the dumps may be a bad read. For both, the page lists the modules that differ. Published modules tied to no board stand under **Unknown**.
