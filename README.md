<p align="center">
  <img src="logo.svg" width="76" height="76" alt="SILT logo">
</p>

<h1 align="center">SILT</h1>

<p align="center">
  <b>Self-Building Program</b><br>
  <i>The AI breaks things, SILT rolls them back.</i>
</p>

<p align="center">
  <a href="README.ru.md">Русский</a> · <b>MIT License</b> · <b>Windows</b> · <b>Electron</b> · <b>v1.0.0</b>
</p>

---

**SILT** is a free, open-source desktop app that turns the browser AI you already use (**DeepSeek, Qwen, Kimi**) into a local coding agent for a folder on your computer. No API keys, no subscriptions: SILT works directly through the free web chats you are logged into.

It reads the AI's replies, executes commands inside a **sandboxed work folder (`roof/`)**, and types the results back into the chat. Before every burst of changes it saves a **snapshot**, so a broken project is always one rollback away.

> [!TIP]
> **Verified by VirusTotal (v1.0.0)**
>
> All release files are built from open source and verified clean:
> - **[Installer scan report (SILT-Setup.exe)](https://www.virustotal.com/gui/file/3650ba7a98923dce7566b5657c30c57cfa62a1e860954413051f460cf9995013?nocache=1)**
> - **[Application scan report (SILT.exe)](https://www.virustotal.com/gui/file/58e75e4c3511f1e40a5f5dfa4d269c8fa5b88b44b79c22b87450a1e8e85db003/detection)**


## Why

AI code editors are either paid, require API keys, or make you nervous: the AI will eventually break something, and then you spend an evening restoring files by hand. SILT is the safety harness for that (let the AI try, keep the parachute).

## How it works

```mermaid
flowchart LR
  AI["Browser AI chat<br/>DeepSeek · Qwen · Kimi"] -->|reply text| R["Page reader<br/>(sandboxed preload)"]
  R --> P["Parser<br/>JSON repair · DSML fallback"]
  P -->|"{ tool, arguments }"| M["MCP server<br/>(separate process)"]
  M --> F[("roof/<br/>the AI's work folder")]
  M -.->|"snapshot before changes"| S[("snapshots")]
  M -->|results| W["Page writer<br/>(Manual / Autowork)"] --> AI
```

1. Open a chat in SILT's window and click **Paste JSON context** in the sidebar to introduce the tool protocol.
2. SILT waits until the AI finishes writing, reads the reply and extracts commands. Sloppy JSON is repaired automatically (missing quotes, trailing commas, unescaped quotes inside code, forgotten brackets), and native DeepSeek **DSML** tags are supported as a fallback.
3. Commands run in a separate MCP server locked strictly inside `roof/`.
4. Results are pasted back into the chat (or sent automatically if **Autowork** is enabled), and the AI continues.

## What you get

- **A sandbox with a parachute.** All AI files live in `roof/`. Paths outside it, `..`, device names and symlinks are refused. Snapshots are stored outside `roof/`, out of the AI's reach, and a rollback saves the current state first so it can be undone too.
- **Six tools for the AI:** `read_file`, `write_file`, `list_files`, `run_command`, `snapshot`, `rollback`. `write_file` checks `.js` and `.json` syntax automatically; long files are written in parts with `append`.
- **Styled Security Gate.** `run_command` shows an in-app confirmation modal (`SILT: Security`) before running anything (only safe read-only checks like `node --check` and `npm test` without shell operators pass automatically).
- **Manual mode & configurable Autowork.** By default, SILT pastes results into the input box so you send them yourself. Enabling **Autowork** automates sending with millisecond-randomized human delays and a 3-step **Speed / Ban risk** slider:
  - **Slow** (`4-10s`, Low risk)
  - **Norm** (`3-7s`, Med risk)
  - **Fast** (`2-5s`, High risk)
- **One-click context setup.** The **Paste JSON context** button in the sidebar inserts the starter tool prompt into any new chat.
- **Isolated sessions.** Every AI provider runs in its own persistent session partition, and external OAuth/links open cleanly in your default browser.
- **No runtime dependencies.** Plain Node and Electron; hand-written MCP subset (JSON-RPC over stdio); snapshots are plain folder copies.

## Quick start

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


## Supported AIs

| AI | Status | Notes |
| --- | --- | --- |
| **DeepSeek** | Tested & working | Supports both JSON and native `<DSML>` tool calls |
| **Qwen** | Supported | Works via `chat.qwen.ai` |
| **Kimi** | Supported | Works via `kimi.ai` |
| **Custom** | Extensible | Add selectors in `core/adapters/<site>.js` and register in `core/config/ais.json` |

## Project layout

```text
core/                 SILT core. The AI never writes here.
  config/             configuration files and loader
  adapters/           DOM selectors for DeepSeek, Qwen, Kimi
  parser/             reply text -> commands (extract, JSON repair, DSML, validate)
  mcp/                MCP server: protocol, sandbox, tools
  snapshots/          snapshot store and automatic snapshots
  pipeline/           turn execution and ledger of handled replies
  humanizer/          pacer: speed presets, millisecond jitter and hourly cap
  electron/           main process, windows, preloads, security gate, sidebar UI
build/                icon generator and build resources
roof/                 the work zone: your project, written by the AI
.silt/                runtime data: snapshots, logs, ledger (git-ignored)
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
