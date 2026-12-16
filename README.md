<p align="center">
  <img src="logo.svg" width="76" height="76" alt="SILT logo">
</p>

<h1 align="center">SILT</h1>

<p align="center">
  <b>Self-Building Program</b><br>
  <i>The AI breaks things, SILT rolls them back.</i>
</p>

<p align="center">
  <a href="README.ru.md">Русский</a> · <b>MIT License</b> · <b>Windows</b> · <b>Electron</b> · <b>v2.5.0</b>
</p>

---

**SILT** turns any free browser AI chat (**DeepSeek, Qwen, Kimi, Google AI**, or any custom web chat) into a modular local platform that can build software, edit Godot 4 games, generate images, and automate workflows right on your computer **with zero API keys and zero subscriptions.**

Because SILT connects web chats to a sandboxed local MCP server and a **Preset + Skill plugin system**, an AI can do things it was never designed to do out of the box — for example, **teaching DeepSeek to draw vector SVG and pixel-art XPM images and render them straight to PNG**, or directly editing and running **Godot 4** projects while keeping automatic rollback snapshots as a safety net.

## Why

Most AI coding tools either charge monthly fees, burn through API tokens, or give the model unchecked access to break your files. SILT lets you use the free web AIs you already have, equips them with modular local skills, and wraps every change in automatic snapshots so any mistake is one rollback away.

## How it works

```mermaid
flowchart LR
  AI["Browser AI chat<br/>DeepSeek · Qwen · Kimi · Google AI · Custom"] -->|reply text| R["Page reader + Auto-Layout<br/>(sandboxed preload)"]
  R --> P["Parser<br/>JSON repair · DSML fallback"]
  P -->|"{ tool, arguments }"| M["MCP server<br/>(Presets & Skills)"]
  M --> F[("roof/ & plugin contours<br/>sandboxed workspace")]
  M -.->|"snapshot before changes"| S[("snapshots")]
  M -->|results| W["Page writer<br/>(Manual / Autowork)"] --> AI
```

1. Open any AI chat tab (or add a custom site via **`+`**), pick a **Preset** and toggle the **Skills** you need in the sidebar, then click **Paste JSON context**.
2. SILT waits for the AI to finish writing, extracts tool calls, and automatically repairs broken JSON (missing quotes, trailing commas, unescaped quotes in code) or parses native DeepSeek **DSML** tags.
3. Commands run inside an isolated MCP server process — either inside `roof/` or inside a plugin's dedicated contour (`Godot Project Folder`, `Images Folder`, etc.).
4. Results are pasted back into the chat (or sent automatically with **Autowork**), and the AI continues step by step.

## What you get

- **Modular Preset & Skill Architecture.** Combine one active **Preset** (personality or core mode) with any number of **Skills** (Godot 4 development, image rendering, plugin creation) without bloating the starter prompt — the AI loads skill guides on demand via `plugin_info`.
- **Sandboxed Workspace with Automatic Rollbacks.** Base file tools (`read_file`, `write_file`, `list_files`, `run_command`, `snapshot`, `rollback`) stay locked inside `roof/`. Paths outside `roof/`, `..`, device names, and symlinks are blocked, and every batch of edits creates a snapshot outside the AI's reach.
- **Native Sidebar Controls for Plugins.** Plugins can declare input folders (`input`), external executables (`executor`, e.g., `Godot.exe`), multi-option segmented switches (`SVG | XPM`), boolean toggles, and one-click quick actions right in the sidebar.
- **Custom Tabs & Multi-Account Sessions.** Click **`+`** to add any web AI with its own isolated session partition — run multiple accounts of the same provider side by side.
- **Self-Healing DOM Layout (`Auto-Layout`) & Browser Auth Bridge (`🔑`).** SILT automatically detects and repairs chat selectors when sites change their UI, and lets you log in via system Chrome/Edge (`🔑`) to transfer cookies and `localStorage` into SILT.
- **Styled Security Gate (`SILT: Security`).** Shell commands (`run_command`) and sensitive plugin actions (like launching a game via `godot_run`) require explicit one-click confirmation before execution.
- **Manual Mode & Humanized Autowork.** Paste results manually by default, or enable **Autowork** with randomized human delays and a 3-step **Speed / Ban risk** slider (`Slow`, `Norm`, `Fast`).
- **Zero Runtime Dependencies.** Pure Node.js and Electron with a custom JSON-RPC MCP implementation and built-in GitHub Releases updater.

## Official Pre-installed Plugins

| Plugin | Kind | What it does |
| --- | --- | --- |
| **SILT (Default)** | `preset` | Standard coding agent mode working inside the sandboxed `roof/` folder. |
| **Jarvis** | `preset` | Polite, composed British AI assistant persona with subtle dry wit. |
| **Godot 4 Dev** | `skill` | Inspects, edits, validates (`--headless --check-only`), and runs existing **Godot 4.x** projects (`.gd`, `.tscn`, `.tres`, `.gdextension`, `project.godot`) with per-file backups. |
| **Image Maker** | `skill` | Generates vector **SVG**, pixel-art **XPM**, charts, and ASCII art, and renders them straight to **PNG** using SILT's built-in Chromium engine and `zlib` — no external tools required. |
| **Plugin Maker** | `skill` | Builds and validates new SILT presets and skills inside `roof/` and installs them directly into `plugins/` via `install_plugin` with live sidebar refresh. |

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
  plugins/            plugin loader, manifest validator, state (.silt/plugins.json), contour isolation, built-in silt preset
  parser/             reply text -> commands (extract, JSON repair, DSML, validate)
  mcp/                MCP server: protocol, sandbox, base tools, meta tools (plugin_list, plugin_info, tool_list)
  snapshots/          snapshot store and automatic snapshots
  pipeline/           turn execution and ledger of handled replies
  humanizer/          pacer: speed presets, millisecond jitter and hourly cap
  electron/           main process, windows, preloads, CDP auth bridge, updater, UI
addons/               optional user extensions loaded at startup
plugins/              official & user plugins: presets and skills (godot-dev, image-maker, jarvis, plugin-maker, etc.)
build/                icon/banner generator and build resources
roof/                 the work zone: your project, written by the AI
.silt/                runtime data: tabs, layout cache, plugin state, snapshots, logs (git-ignored)
tests/                automated architecture & unit test suite (npm test)
```

## Plugins: presets and skills

A plugin is a folder with a `plugin.json`. Built-in plugins live in `core/plugins/builtin/`, yours in `plugins/`. Every plugin has a `kind`:

| Kind | What it is | In the sidebar | Its `prompt.md` |
| --- | --- | --- | --- |
| `preset` | a role or working mode (`SILT (Default)`, `Godot 4 Dev`) | at the top, radio button `◉`/`○`, badge `preset`; exactly one is active | goes into the starter prompt at once (`promptMode` append or replace) |
| `skill` | an optional ability (`Image Maker`, `Plugin Maker`) | below the presets, checkbox `☑`/`☐`; any number can be on | **not** in the starter prompt: only one line `- <id>: <summary>` is; the AI reads the rest with `plugin_info` |

`summary` is one line of at most 140 characters (the first line of `description` if missing). A skill must keep `promptMode: "append"` and `toolsMode: "extend"`.

Three meta tools exist in every mode (also with `toolsMode: "only"`): `plugin_list` (the active preset and skills, one line each), `plugin_info {"id"}` (full `prompt.md`, tools and settings of one active plugin) and `tool_list` (all active tools, numbered and grouped by the plugin they come from; `base` is SILT itself).

```text
plugins/my-plugin/
  plugin.json    id (= folder name), name, kind, summary, promptMode, toolsMode, prompt, input, executor, switches, quickActions, ui
  prompt.md      instructions (see the table above for when they reach the AI)
  index.js       module.exports = { tools: { name: { description, inputSchema?, requiresApproval?, async handler(args, ctx) } } }
  lib/           read-only library, copied into roof/ with copy_from_lib (presets in extend mode)
  data/          read-only reference data for the plugin's own tools
```

Each active plugin gets its own `ctx = { roofDir, inputDir, executorPath, switches, libDir, dataDir, pluginDir }` with its own folder, executable and switches (shown in the sidebar under the list). Tool names must be unique among the plugins that are active together. `requiresApproval: "what it does"` makes SILT ask the user to click Allow once before each call of a tool that can run code. `toolsMode: "only"` (presets only) leaves just the plugin's own tools plus `snapshot`, `rollback` and the meta tools. Plugin code is trusted code that you install yourself (like `addons/`).

## Please read: terms and privacy

SILT automates interactions with the web chats you are logged into. AI providers may restrict automated use in their Terms of Service, and accounts can be limited if used aggressively. Use **Manual mode** or the **Slow** preset to minimize risk, and use SILT at your own responsibility. Remember that any file content or command output read by the AI is sent back into that chat service.

## Development

```bash
npm test             # runs the full architecture & unit test suite
```

## License

[MIT](LICENSE)
