# Contributing to ByteRipperWeb

What a fork needs and a reader of the [README](README.md) does not.

The web edition is a port of [ByteRipper](https://github.com/maxshevelev/ByteRipper),
checked against the macOS app's own unit tests, ported with the code they cover.
What is left to port is listed with priorities in [Design/GAPS.md](Design/GAPS.md),
the plan and its milestones are in
[Design/IMPLEMENTATION_PLAN.md](Design/IMPLEMENTATION_PLAN.md), and what is in
scope at all, and what the browser takes away, is in
[Design/ANALYSIS.md](Design/ANALYSIS.md). The Windows shell is described in
[desktop/README.md](desktop/README.md).

What `main` holds today runs at
[/ByteRipperWeb/preview/](https://maxshevelev.github.io/ByteRipperWeb/preview/).

## Stack

TypeScript throughout, React 19 and Vite for the interface, the hex grid drawn
on canvas, all heavy work in Web Workers. Static hosting, no server.

## Build and run

Node 22.18 or newer, which is what runs TypeScript files without a compile
step — the benchmark harness is written in TypeScript and Node executes it
directly, so there is no build tool in that path and no dependency standing in
for one.

```bash
npm install
npm run dev      # Vite dev server
npm run check    # types, lint, unit tests — what CI runs
npm run bench    # performance table against benchmarks/fixtures/
npm run build    # production bundle
```

`npm run bench` wants a real dump in `benchmarks/fixtures/` (gitignored). With
nothing there it measures a synthetic stand-in and says so; those numbers are
for watching a trend, not for quoting.

The frame cost of a repaint and of a scroll cannot be measured in Node, which
has no canvas. Those rows live in a page: `npm run dev`, then open
`/benchmarks/paint/`.

Chromium browsers get the File System Access API, which is what makes *Save*
mean *save in place* and lets the pattern library live in a folder. Firefox and
Safari are fully usable and save a copy through the download flow — the
interface says which one you are getting rather than pretending.

Chromium offers that API only to a secure page: `https://`, or
`http://localhost`. The dev server opened from another machine at
`http://192.168.…:5173` is not one, so there it behaves like Firefox — saving
downloads a copy and the Favorites tab has no Move…. Open it on the machine
running the server, or allow the address in
`chrome://flags/#unsafely-treat-insecure-origin-as-secure`.
