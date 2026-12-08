<p align="center">
  <img src="logo.svg" width="76" height="76" alt="SILT logo">
</p>

<h1 align="center">SILT</h1>

<p align="center">
  <b>Self-Building Program</b><br>
  <i>The AI breaks things, SILT rolls them back.</i>
</p>

<p align="center">
  <a href="README.ru.md">Русский</a> · <b>MIT License</b> · <b>Windows</b> · <b>Electron</b> · <b>v2.0.0</b>
</p>

---

**SILT** is a free, open-source desktop app that turns any browser AI chat (**DeepSeek, Qwen, Kimi, Google AI**, or any custom web chat) into a local coding agent for a folder on your computer. No API keys, no subscriptions: SILT works directly through the free web chats you are logged into.

It reads the AI's replies, executes commands inside a **sandboxed work folder (`roof/`)**, and types the results back into the chat. Before every burst of changes it saves a **snapshot**, so a broken project is always one rollback away.

> [!TIP]
> **Verified by VirusTotal (v2.0.0)**
>
> All release files are built from open source and verified clean:
> - **[Installer scan report (SILT-Setup.exe)](https://www.virustotal.com/gui/file/8548f208e25351c36a3a0e3086ed47c43fdb5a8f2bca9af4e7ca7b4630c8fc2b?nocache=1)**
> - **[Updater / App scan report (SILT-Update.exe)](https://www.virustotal.com/gui/file/f9bff3267530dc6705fa82b2199118f0cb0677f8b2a84a6004d5666cce8aa362?nocache=1)**

## Why

AI code editors are either paid, require API keys, or make you nervous: the AI will eventually break something, and then you spend an evening restoring files by hand. SILT is the safety harness for that (let the AI try, keep the parachute).

## How it works

```mermaid
flowchart LR
  AI["Browser AI chat<br/>DeepSeek · Qwen · Kimi · Google AI · Custom"] -->|reply text| R["Page reader + Auto-Layout<br/>(sandboxed preload)"]
  R --> P["Parser<br/>JSON repair · DSML fallback"]
  P -->|"{ tool, arguments }"| M["MCP server<br/>(separate process)"]
  M --> F[("roof/<br/>the AI's work folder")]
  M -.->|"snapshot before changes"| S[("snapshots")]
  M -->|results| W["Page writer<br/>(Manual / Autowork)"] --> AI
```

1. Open or add any AI chat tab in SILT's sidebar and click **Paste JSON context** to introduce the tool protocol.
2. SILT waits until the AI finishes writing, reads the reply and extracts commands. Sloppy JSON is repaired automatically (missing quotes, trailing commas, unescaped quotes inside code, forgotten brackets), and native DeepSeek **DSML** tags are supported as a fallback.
3. Commands run in a separate MCP server locked strictly inside `roof/`.
4. Results are pasted back into the chat (or sent automatically if **Autowork** is enabled), and the AI continues.

## What you get

- **A sandbox with a parachute.** All AI files live in `roof/`. Paths outside it, `..`, device names and symlinks are refused. Snapshots are stored outside `roof/`, out of the AI's reach, and a rollback saves the current state first so it can be undone too.
- **Six tools for the AI:** `read_file`, `write_file`, `list_files`, `run_command`, `snapshot`, `rollback`. `write_file` checks `.js` and `.json` syntax automatically; long files are written in parts with `append`.
- **Custom tabs & multi-account sessions.** Click **`+`** in the sidebar to add any AI website with its own isolated session partition — you can even open multiple tabs of the same provider signed into different accounts at once.
- **Self-healing DOM layout (`Auto-Layout`).** SILT automatically detects and repairs input, send, and reply selectors when a chat site updates its UI or when you add a brand-new AI site (plus a manual **`🔧`** re-scan button in the bottom bar).
- **Native Browser Auth Bridge (`🔑`).** For sites that block Google OAuth inside embedded browsers, click **`🔑`** to sign in through your system Chrome or Edge and automatically transfer cookies and `localStorage` back into SILT.
- **Styled Security Gate.** `run_command` shows an in-app confirmation modal (`SILT: Security`) before running anything (only safe read-only checks like `node --check` and `npm test` without shell operators pass automatically).
- **Manual mode & configurable Autowork.** By default, SILT pastes results into the input box so you send them yourself. Enabling **Autowork** automates sending with millisecond-randomized human delays and a 3-step **Speed / Ban risk** slider (`Slow`, `Norm`, `Fast`).
- **Built-in GitHub Releases Updater & Addons.** Checks for new releases automatically and supports custom extensions in `addons/` without modifying `core/`.
- **No runtime dependencies.** Plain Node and Electron; hand-written MCP subset (JSON-RPC over stdio); snapshots are plain folder copies.

### Quick start

### Option A: Standalone Windows Installer (no Node.js required)
1. Download **`SILT-Setup.exe`** from the [Releases](https://github.com/re5erv/silt/releases) page.
2. Run the installer: it sets up the `roof/` workspace folder and optionally creates desktop shortcuts for SILT and `roof/`.
3. Pick **DeepSeek**, **Qwen**, or **Kimi** in the sidebar and log in.
4. Click **Paste JSON context**, type your task after `Task: `, and press Enter.

### Option B: Run from source

```bash
git clone https://github.com/re5erv/silt.git && cd silt
npm install          # installs Electron
npm start
```

To build the Windows installer yourself:

```bash
npm run build        # outputs dist/SILT-Setup.exe
```

If a page fails to load or nothing happens, check `.silt/logs/silt.log`.

## Tested AIs

| AI | URL | Status | Notes |
| --- | --- | --- | --- |
| **DeepSeek** | `https://chat.deepseek.com` | Tested & working | Supports both JSON and native `<DSML>` tool calls |
| **Qwen** | `https://chat.qwen.ai` | Tested & working | Includes automatic A/B prompt dismissal quirk |
| **Kimi** | `https://kimi.ai` | Tested & working | Auto-layout reply detection & `🔑` browser auth supported |
| **Google AI** | `https://google.com/ai` | Tested & working | Add via `+` button; auto-layout detects selectors automatically |
| **Custom sites** | Any `https://` chat | Supported | Add directly via **`+`** in the sidebar — no code edits required |

## Project layout

```text
core/                 SILT core. The AI never writes here.
  config/             configuration files, user tabs store (.silt/tabs.json)
  adapters/           base DOM selectors and generic fallback adapter
  layout/             self-healing DOM probe, selector generator and cache
  quirks/             site-specific DOM workarounds (e.g. Qwen A/B prompts)
  addons/             optional user extension loader (addons/)
  parser/             reply text -> commands (extract, JSON repair, DSML, validate)
  mcp/                MCP server: protocol, sandbox, tools
  snapshots/          snapshot store and automatic snapshots
  pipeline/           turn execution and ledger of handled replies
  humanizer/          pacer: speed presets, millisecond jitter and hourly cap
  electron/           main process, windows, preloads, CDP auth bridge, updater, UI
addons/               optional user plugins loaded at startup
build/                icon/banner generator and build resources
roof/                 the work zone: your project, written by the AI
.silt/                runtime data: tabs, layout cache, snapshots, logs (git-ignored)
tests/                automated test suite (npm test)
```

## Please read: terms and privacy

SILT automates interactions with the web chats you are logged into. AI providers may restrict automated use in their Terms of Service, and accounts can be limited if used aggressively. Use **Manual mode** or the **Slow** preset to minimize risk, and use SILT at your own responsibility. Remember that any file content or command output read by the AI is sent back into that chat service.

## Development

```bash
npm test             # runs the full architecture & unit test suite
```

## License

[MIT](LICENSE)
