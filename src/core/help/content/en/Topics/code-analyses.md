# Code Analyses and the Analysis Server

> A code analysis is what Ghidra found in one PEI or DXE module, or in the firmware of an embedded controller (EC) — its functions, instructions and decompiled C, and the names a review gave them. The analyses are kept on an analysis server, which every PC in a network can connect to.

@covers settings.code-analysis
@covers settings.code-analysis.server
@covers toolbar.server

An analysis is made by the Ghidra skill, outside ByteRipper, and stored on the server.

## Where the analyses are kept

The analyses are kept on an analysis server, `byteripper-server`, a program running on a machine in the network. The server is connected in **Settings ▸ Code Analysis**, as described below; with no server connected, there are no analyses to read. **Disconnect** in the same tab ends the connection: the address stays in the field and the token stays kept, so **Connect** restores it.

## Connecting to a server

The server is set up once, on the machine that runs it, in a terminal:

1. `byteripper-server token add --name admin --rights admin` makes the server's admin token and prints it once. The server keeps only its hash, and it does not start without one.
2. `byteripper-server token add --name <pc-name> --preset app` makes the token of one PC: every PC, and every script that reads the server, has a token of its own. The secret is printed once and kept nowhere.
3. `byteripper-server --listen 127.0.0.1:8765 --listen 100.64.0.7:8765` starts the server on the addresses given: the machine's own loopback address for programs on the server itself, and the private-network address for the other computers.

Every address the server listens on, its own loopback included, requires a token. The address is usually the server's address in a private network such as Tailscale, which also encrypts the connection.

On each PC, in **Settings ▸ Code Analysis**:

1. Enter the address as `http://host:port` and the token the server printed for this PC.
2. Click **Connect**.

The line below the fields says whether the server is reached. A token the server refuses, or no token kept on this PC, is reported as that, not as an unreachable server; a refusal names the rights the token lacks. The token is kept on this PC encrypted by the operating system, for the current user only, and is not shown again; where the system offers no encryption, no token can be kept, and the tab says so. When the token field is left empty, the token already kept is used. When the server cannot be reached, the line says so, and the connection is retried by itself.

## The server's state in the toolbar

While a server is connected, the toolbar shows the state of the server after the help button. The server sends a short signal every 5 seconds, and the app watches for it. A grey cloud means the signal arrives. An amber cloud with an exclamation mark, in bold lines, means the signal is late, by about 8 seconds: nothing has failed yet. A red cloud with a cross means the connection is lost: no signal for about 20 seconds, no network on this PC, or a server that does not answer or refuses this PC's token; the pointer over it gives the reason. While the app is connecting, the cloud pulses. A server of an earlier version sends no signal: the cloud stays amber while it answers, and the app learns of a lost connection only when a request fails, which can take up to a minute. With no server connected, there is no such icon. A click on the cloud opens **Settings ▸ Code Analysis**, where the server and its token are set.
