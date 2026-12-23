# Code Analyses and the Analysis Server

> A code analysis is what Ghidra found in one PEI or DXE module, or in the firmware of an embedded controller (EC) — its functions, instructions and decompiled C, and the names a review gave them. The analyses are kept on an analysis server, which every PC in a network can connect to.

@covers settings.code-analysis
@covers settings.code-analysis.server
@covers toolbar.server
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

The firmware of an ITE embedded controller with an NDS32 core, such as `ITE8380-EC-V0.00`, is a module as well. Its row in the UEFI tree carries the code badge as a PE32 or TE image does. The module is the image itself, up to where its code ends, not the whole block: the erased bytes after it and the controller's run-time data are not part of it. One byte of the image, which the controller rewrites in its own flash memory, does not count towards the module's identity. A copy of the firmware in a BIOS update and a dump read from the controller's chip therefore carry the same badge.

## Opening a module with its analysis

**Open with Code** opens a module whose bytes have a stored analysis as a [[topic:fragments|fragment panel]], named after the module and the image's format, such as `SecCore ▸ PE32` or `S3RestoreAcpiPei ▸ TE`; the panel of EC firmware is named after the module its review named, followed by `EC`. The item is in the menu of the module's image — its TE or PE32 section, or the EC image — and a double click on that row opens the panel as well; the module's file carries the badge too, and its tooltip points to the image. Such an image offers no item to open its body; saving the body still extracts the module. **Open with Code** also stands under the summary that **(i)** shows, and under the list of an EC image's **(i)** when the image has an analysis.

The panel shows the module's bytes, and its header and its pill in the dock carry the **Code** badge. The bytes are a snapshot of the module as it was analysed: changes made in the panel are not written back to the dump, and **Update in Parent** refuses them. To change the module, edit the dump and have the module analysed again. Moved to another tab or window, the panel arrives there as a Code panel. Put on a pane of a tab, it becomes the tab's first pane; a file beside it without unsaved changes is closed. The panel is reopened with the workspace. When its analysis cannot be read, the panel opens with the module's bytes and without the **Code** badge, and the warning after the launch names it; the panel stays saved, and the next launch tries again.

## Where the analyses are kept

The analyses are made and kept on an analysis server: `byteripper-server`, a program running on a machine in the network. Every PC connected to the same server reads the same analyses, so a module reviewed once is available to all of them. The server's address and this PC's token are entered in **Settings ▸ Code Analysis**, as described below.

- **With a token** — ByteRipper connects to the server and shows its analyses.
- **Without a token** — only the analyses already read from the server and copied to this PC are shown. A PC that has never been connected to a server has none.

## Readiness circle and New marks

Two switches at the bottom of **Settings ▸ Code Analysis** change how analyses are marked on screen. They change nothing in the analyses themselves and take effect at once, in the panels already open.

- **Show how far a module's review has got** — on, the UEFI tree shows the readiness circle described above. Off, no readiness circle is shown anywhere, neither in the tree nor in the Code panel's title. The module's file then carries no code badge; the section with the module's image carries a plain code mark, the same for every review state. The origin word and **(i)** stay.
- **Mark what a new revision changed as New** — on, the Code panel marks the functions and the description that a newer revision changed, as described on [[topic:code-panel|Code Panel]]. Off, nothing is marked and no explanation of a change is shown above the code: every change counts as read as soon as it is on screen, and the marks already shown are removed. When the switch is turned on again, only changes that arrive after that are marked; the revisions received while it was off are not marked afterwards.

## Connecting to a server

The server is set up once, on the machine that runs it, in a terminal:

1. `byteripper-server token add --name admin --rights admin` makes the server's admin token and prints it once. The server keeps only its hash, and it does not start without one.
2. `byteripper-server token add --name <pc-name> --preset app` makes the token of one PC: every PC, and every script that reads the server, has a token of its own. The secret is printed once and kept nowhere.
3. `byteripper-server --listen 127.0.0.1:8765 --listen 100.64.0.7:8765` starts the server on the addresses given: the machine's own loopback address for programs on the server itself, and the private-network address for the other computers.

Every address the server listens on, its own loopback included, requires a token. The address is usually the server's address in a private network such as Tailscale, which also encrypts the connection.

On each PC, in **Settings ▸ Code Analysis**:

1. Enter the address as `http://host:port` and the token made for this PC.
2. Click **Connect**.

While a token is kept, the tab shows **Kept on this PC** in place of the token field. **Remove Token…** deletes the token and disconnects from the server; the address and the analyses already copied to this PC stay. To replace a token, remove it and enter the new one.

The line below the fields says whether the server is reached. A token the server refuses is reported as that, not as an unreachable server; a refusal names the rights the token lacks. The token is kept on this PC encrypted by the operating system, for the current user only, and is not shown again; where the system offers no encryption, no token can be kept, and the tab says so. When the server cannot be reached, the line says so, and the connection is retried by itself.

## The server's state in the toolbar

While a server is connected, the toolbar shows the state of the server after the help button. The server sends a short signal every 5 seconds, and the app watches for it. A grey cloud means the signal arrives. An amber cloud with an exclamation mark, in bold lines, means the signal is late, by about 8 seconds: nothing has failed yet. A red cloud with a cross means the connection is lost: no signal for about 20 seconds, no network on this PC, or a server that does not answer or refuses this PC's token; the pointer over it gives the reason. While the app is connecting, the cloud pulses. A server of an earlier version sends no signal: the cloud stays amber while it answers, and the app learns of a lost connection only when a request fails, which can take up to a minute. Without a token, there is no such icon. A click on the cloud opens **Settings ▸ Code Analysis**, where the server and its token are set.
