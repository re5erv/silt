<h1 align="center">SILT</h1>

<p align="center">
  <b>Self-Building Programm</b><br>
  <i>The AI breaks things — SILT rolls them back.</i>
</p>

<p align="center">
  <a href="README.ru.md">Русский</a> ·
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A518-339933">
  <img alt="electron" src="https://img.shields.io/badge/built%20with-Electron-47848F">
  <img alt="status" src="https://img.shields.io/badge/status-early%20(0.2)-orange">
</p>

---

**SILT** is a free, open-source desktop app that turns the browser AI you already use — DeepSeek, Qwen — into a coding agent
for a folder on your computer. No API keys, no subscriptions: SILT works through the free chats you are logged into.

It reads the AI's replies, runs the commands in them inside a **sandboxed work folder**, and types the results back into
the chat. Before every burst of changes it saves a **snapshot**, so a broken project is one rollback away.

## Why

AI code editors are either paid, or need an API key, or make you nervous — because the AI will eventually break something,
and then you spend an evening restoring files by hand. SILT is the safety harness for that: let the AI try, keep the
parachute.

## How it works

```mermaid
flowchart LR
  AI["Browser AI chat<br/>DeepSeek · Qwen"] -->|reply text| R["Page reader<br/>(sandboxed preload)"]
  R --> P["Parser<br/>extract · repair · validate"]
  P -->|"{ tool, arguments }"| M["MCP server<br/>(separate process)"]
  M --> F[("roof/<br/>the AI's work folder")]
  M -.->|"snapshot before changes"| S[("snapshots")]
  M -->|results| W["Page writer"] --> AI
```

1. You chat with the AI in SILT's window. The AI answers with small JSON commands, for example
   `{"tool":"write_file","arguments":{"path":"snake/index.html","content":"..."}}`.
2. SILT waits until the AI has finished writing, reads the reply and finds the commands. Sloppy JSON is repaired
   (a missing quote, a trailing comma, quotes inside code, a forgotten bracket); what cannot be read is explained to the AI.
3. The commands run in a separate MCP server that can only touch `roof/`.
4. One message with the results goes back into the same chat, and the AI continues.

## What you get

- **A sandbox with a parachute.** Files live in `roof/`. Paths outside it, `..`, device names and symlinks are refused.
  Snapshots are stored outside `roof/`, out of the AI's reach, and a rollback saves the current state first, so it can be undone too.
- **Six tools for the AI:** `read_file`, `write_file`, `list_files`, `run_command`, `snapshot`, `rollback`.
  `write_file` checks `.js` and `.json` syntax and tells the AI at once; long files go in parts with `append`.
- **You stay in control of commands.** `run_command` asks you first (only `npm test` and `node --check ...` without shell
  operators are let through).
- **Calm pace.** At least 4 seconds between automatic messages and at most 90 per hour (configurable).
- **Never twice.** A reply that was already handled is remembered, also across restarts; the reply that was on the page when
  you opened it is ignored.
- **Minimal window:** a list of AIs, the chat, and a status line. Every AI has its own session, so logins are kept apart.
- **No runtime dependencies.** Plain Node and Electron; hand-written MCP subset (JSON-RPC over stdio); snapshots are plain
  folder copies you can open in any file manager.

## Quick start

Install [Node.js](https://nodejs.org) (LTS), then:

```bash
git clone https://github.com/<you>/silt.git && cd silt
npm install          # installs Electron
npm start
```

On Windows you can double-click `start.bat` instead (it installs Electron on the first run).

1. Pick **DeepSeek** or **Qwen** in the sidebar and log in.
2. Start a new chat and paste the instructions below as your first message.
3. Ask for something: *"Write a snake game in `snake/`."* Watch `roof/` and the status line in the sidebar.

<details>
<summary><b>Instructions to paste into the AI chat</b> (SILT does not send them automatically yet)</summary>

```text
I work on a project folder with a small helper app called SILT. It reads JSON commands from your replies, runs them in the folder and sends you the results.

To do something in the project, put one JSON object per command in your reply, each in its own ```json code block, for example:
{"tool":"write_file","arguments":{"path":"snake/index.html","content":"<!DOCTYPE html>\n<html>...</html>"}}

Available tools (arguments in [brackets] are optional):
- write_file: path, content, [append], [allowEmpty]
- read_file: path, [startLine], [endLine]
- list_files: [dir], [depth]
- run_command: command, [timeoutMs]
- snapshot: [label]
- rollback: [id]

A few requests:
- Please write valid JSON: all keys and values in double quotes, newlines inside "content" as \n, double quotes inside the text as \", backslashes as \\.
- Please create files with write_file instead of pasting code into the chat (any type: .py, .js, .html, .bat, .txt).
- Please keep each "content" under about 3000 characters. For a longer file send the first part with write_file and the next parts with "append":true.
- Paths are relative to the project folder.
- When a result arrives, go on with the next step. A command that already worked does not need to be sent again.
- Please keep your text short.
```

</details>

If the window stays blank or nothing happens, read `.silt/logs/silt.log`: failed network requests and every reply that contained commands are logged there.

## Supported AIs

| AI | Status |
| --- | --- |
| DeepSeek | adapter written, tested on a stand-in page; **not yet checked on the live site** |
| Qwen | adapter written; **not yet checked** |
| anything else | add an adapter: `core/adapters/<site>.js` (selectors only) and an entry in `core/config/ais.json` |

An adapter is data, not code: where the AI's replies, the input box and the send button are. The reading engine is shared.
Sites change their markup, so adapters are the part most likely to need fixes — pull requests are welcome.

## Project layout

```
core/                 SILT itself. The AI never writes here.
  config/             the only configuration files and their loader
  adapters/           selectors of each AI site
  parser/             reply text -> commands (extract, repair, schema, validate)
  mcp/                MCP server: protocol, sandbox, tools
  snapshots/          snapshot store and automatic snapshots
  pipeline/           one reply from start to finish, ledger of handled replies
  humanizer/          pacer: minimum pause and hourly cap
  electron/           main process, windows, page preload, bridge, sidebar
roof/                 the work zone: your project, written by the AI
.silt/                runtime data: snapshots, logs, ledger (git-ignored)
tests/                node tests/run.js
```

Project rules, enforced by the tests: every file is at most 25 KB, no catch-all folders (`misc/`, `helpers/`), configuration
only in `core/config`, every function documented, no `console` (one logger), no empty `catch`, no runtime dependencies.

## Roadmap

- [x] MCP server with sandbox, snapshots and rollback
- [x] Parser that repairs common JSON mistakes and explains the rest to the AI
- [x] Page reader and sender, results typed back into the chat
- [x] Pacing and a ledger of handled replies
- [ ] Check the DeepSeek and Qwen adapters on the live sites
- [ ] Send the instructions to the AI automatically
- [ ] Automatic rollback when a check fails after a turn
- [ ] A pause / stop button

## Please read: terms and privacy

SILT drives the web chats you are logged into. Services may restrict automated use in their terms, and an account can be
limited because of it. SILT paces its messages, but that does not make automation allowed: read the terms of the service you
use and use SILT at your own risk. Also remember that whatever the AI reads (`read_file`, command output) is typed back into
the chat, so it goes to that AI service.

## Development

```bash
npm test             # 96 checks, plain Node, no install needed
```

## License

[MIT](LICENSE)
