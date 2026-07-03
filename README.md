# Stoic Browser

<p align="center"><img src="build/icon.png" width="112" alt="Stoic Browser"></p>

A private, minimal Chromium browser for macOS — built on Electron. Deep, calm, and keyboard-first.

<p align="center"><img src="docs/screenshots/home.png" width="820" alt="Stoic Browser — new tab"></p>

## Screenshots

|  |  |
|---|---|
| <img src="docs/screenshots/sidebar.png" alt="Sidebar with tabs"> | <img src="docs/screenshots/command-palette.png" alt="Command palette"> |
| **Collapsible sidebar** — tabs, groups, pinned tabs | **Command palette** (⌘T) — every action, one keystroke away |

## Download

Grab the latest **macOS (Apple Silicon)** build from the [Releases page](https://github.com/nikhil-vibing/stoic-browser/releases).

### First launch (unsigned app)

The app is ad-hoc signed but **not notarized** (no paid Apple Developer account), so
macOS Gatekeeper will warn on first launch. To open it:

1. Move **Stoic Browser** to your **Applications** folder.
2. **Right-click** the app → **Open** → **Open** in the dialog. (Only needed once.)

If macOS still refuses, clear the download quarantine flag and open normally:

```bash
xattr -dr com.apple.quarantine "/Applications/Stoic Browser.app"
```

## Features

- **Minimal, hidden-until-needed chrome** — a thin top bar whose controls reveal on hover; both side panels hidden by default.
- **Vertical tabs, tab groups, and pinned tabs** in a collapsible, resizable sidebar.
- **Custom new-tab page** with a time-based greeting and quick links.
- **Chrome extensions** — install unpacked folders *or* straight from the Chrome Web Store.
- **Downloads** with a live progress ring and an animated indicator.
- **History** (persisted, searchable) and **find-in-page**, **zoom**.
- **Memory Saver** — idle background tabs are discarded to reclaim RAM (Chrome-style), and restored on click.
- **Command palette** (⌘T) and a keyboard-first shortcut system.

## Develop

```bash
npm install
npm run dev
```

## Build the macOS app

```bash
npm run build            # tsc + electron-vite build
npx electron-builder --mac
# → release/Stoic Browser-<version>-arm64.dmg  and  -mac.zip
```

## Tech

Electron 43 · React 18 · electron-vite · per-tab `WebContentsView` · `electron-chrome-web-store`.

## Keyboard shortcuts

| Key | Action |
|---|---|
| ⌘T | Command palette / new tab |
| ⌘L | Focus address bar |
| ⌘B | Toggle sidebar |
| ⌘Y | History |
| ⌘F | Find in page |
| ⌘R | Reload · ⌘W Close tab |
| ⌘[ / ⌘] | Back / forward |
| ⌘+ / ⌘− / ⌘0 | Zoom |
| ⌘1–9 | Jump to tab |
