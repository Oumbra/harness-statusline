# harness-statusline

The same status line in every coding agent you use: Claude Code, Pi, OpenCode, Codex CLI, Copilot CLI and Qwen Code.
One installer for Windows, Linux and macOS. Formerly `claude-statusline`.

![Status line preview](assets/preview.svg)

| Item | Content |
| --- | --- |
| `main` | git branch of the current folder |
| `Opus (high)` | model and effort level |
| `Context` | share of the context window in use |
| `Session` | 5-hour quota, and time left before it resets |
| `Week` | 7-day quota |
| `Fable` | weekly quota specific to the Fable model, shown only from 1% (Claude Code) |
| `Caveman` | mode of the Caveman plugin (Claude Code, Pi) |
| next lines | one bar per background job declared with `progress` |

Percentages are green, then yellow from 70% and red from 90%. Colors are fixed RGB values, so they look the same
whatever your terminal theme. Items without data are hidden.

## Session and Week

These items describe the quota of a paid subscription to a remote model, so they depend on the model in use:

| Model | `Session` | `Week` |
| --- | --- | --- |
| Local (Ollama, LM Studio, llama.cpp…) | hidden | hidden |
| Remote, API key or free access | hidden: no quota is reported | hidden |
| Remote, subscription | shown if the harness gives access to the quota | same |

A model is local when its address is this machine or the local network. In Codex, quotas appear only with the built-in
`openai` provider.

## Install

Node.js 18 or later is required, available in the `PATH`.

```sh
git clone https://github.com/Oumbra/harness-statusline.git
cd harness-statusline
```

| System | Command |
| --- | --- |
| Windows | `install.cmd` (double-clicking works) |
| Linux, macOS | `./install.sh` |

The installer detects the harnesses on the machine and asks which ones to equip. Restart any open session afterwards.
To update, run `git pull`, then the installer again: it does not create duplicates.

| Option | Effect |
| --- | --- |
| `--all` | Equip every detected harness without asking |
| `--harness claude,codex` | Equip these harnesses, even if they are not detected |
| `--with-instructions` | Also ask the agent to declare its long-running jobs (see [Progress bars](#progress-bars)) |
| `--list` | List the harnesses and how each one was detected |
| `--help` | Show the help |

Harness names: `claude`, `pi`, `opencode`, `codex`, `copilot`, `qwen`. The installer's messages are in French.

A status line you already had is replaced, and restored when you uninstall.

## Supported harnesses

| Harness | How it is displayed | `Session` and `Week` |
| --- | --- | --- |
| Claude Code | `statusLine` command | yes |
| Pi | extension that replaces the footer | yes, once the first response has arrived |
| Codex CLI | status line provider (local MCP server) | yes, with a ChatGPT account |
| OpenCode | plugin, bottom row | no: OpenCode does not expose them to plugins |
| Copilot CLI | `statusLine` command | no: Copilot does not send them (its quota is monthly) |
| Qwen Code | `ui.statusLine` command | no: Qwen Code does not send them |
| Goose, Aider | **not supported**: they have no status line | – |
| Crush | **not supported**: its bar cannot be customized, but already shows model, context and quotas | – |

- **OpenCode** 2 is required. Version 1 ignores the plugin.
- **Codex** must support `tui.status_line_provider` (tested with 0.180.0).
- **Pi** shows a single footer. If another extension already sets one, the installer names it and changes nothing.
- **Qwen Code** shows two lines at most, so all progress bars share the second one.
- **Pi** reads the quotas from the response headers of Claude and ChatGPT subscriptions. ChatGPT over WebSocket sends
  none.

## Progress bars

The `progress` command declares a background job. Its bar appears in the sessions opened in the same folder, in every
equipped harness, and disappears once the total is reached.

```sh
node ~/.harness-statusline/progress.mjs start images 89 --label "Build images" --glob 'out/*.png'
```

Progress is read from a log file (`--log`, with or without `--pattern`), from the files produced (`--glob`), or from
calls to `progress.mjs tick`. Run the command without arguments for the full help, in French.

With `--with-instructions`, the installer adds [these instructions](src/PROGRESS.md), written in French, to the global
instructions file of each harness you equip (`CLAUDE.md`, `AGENTS.md`…), so that the agent declares its long-running jobs
by itself. They are then part of the context of all your sessions.

## Uninstall

| System | Command |
| --- | --- |
| Windows | `uninstall.cmd` (double-clicking works) |
| Linux, macOS | `./uninstall.sh` |

It lists the equipped harnesses and asks which ones to clean. Options: `--all` (everything, without asking),
`--harness claude,codex`, `--list` (show what would be removed, change nothing), `--help`.

Only what the installer added is removed. The installer records every change in
`~/.harness-statusline/installation.json`, and the uninstaller works from that record alone:

- Files it created are deleted, unless you modified them since: those are reported and kept.
- In your own configuration files, only the added settings are removed, and your previous status line is restored.
  Changes you made after the installation are kept.
- Folders it created are deleted only if they are empty.
- The backups it made (`*.avant-harness-statusline`) are deleted.
- The scripts, the current progress bars and the cache are removed with the last harness.

## Coming from claude-statusline

Run the installer and choose Claude Code: it takes over the setting. Uninstalling then restores the status line you had
before `claude-statusline`. The old files stay in `~/.claude`, and jobs declared with the old `progress` command are still
displayed. If your `CLAUDE.md` does not import `PROGRESS.md`, you can delete `statusline.sh` or `statusline.ps1`,
`progress/` and `claude-statusline-backup/`.

## Network access and credentials

Claude Code does not pass the Fable quota to the status line. The script therefore reads your Claude Code OAuth token
(`~/.claude/.credentials.json`, or the keychain on macOS) and queries `https://api.anthropic.com/api/oauth/usage` at most
once a minute. The token is sent only to Anthropic. This API is undocumented and may change; if it does, only the `Fable`
item disappears. No request is made if Claude Code uses an API key, another provider or a local model. The other
harnesses make no network access.

## How it works

- `install.mjs`, `uninstall.mjs`: options and prompts. The `.sh` and `.cmd` files only launch them.
- `src/harnais.mjs`: one block per harness (detection, installation). Add new harnesses here; removal needs no extra
  code.
- `src/registre.mjs`: the installation record, and the removal based on it.
- `src/fichiers.mjs`: configuration file edits. The original is copied to `*.avant-harness-statusline` before the first
  change. A file in an unexpected format is reported and left untouched.
- `src/rendu.mjs`: items, order, colors and quota rules, shared by every harness.
- `src/statusline.mjs`: reads the session state of Claude Code, Copilot CLI, Qwen Code and Codex.
- `src/pi.ts`, `src/opencode.tsx`: extensions for Pi and OpenCode.
- `src/progress.mjs`: the `progress` command and its bars.

The installer copies `rendu.mjs`, `statusline.mjs` and `progress.mjs` to `~/.harness-statusline`.

## Test status

Run the automated tests with `node --test`. They use temporary folders, need no harness and make no network access.
GitHub Actions runs them on Linux, macOS and Windows, with Node.js 18 and 24.

On 2026-12-25, the status line and a progress bar were also checked on Windows in the real CLIs, with a throwaway home
folder and a mock model:

| Harness | Version | Displayed | Quotas |
| --- | --- | --- | --- |
| Claude Code | 2.1.358 | yes | automated tests only |
| Pi | 1.11.0 | yes | yes, with simulated headers |
| Codex CLI | 0.180.0 | yes | automated tests only |
| OpenCode | 2.6.7 | yes | – |
| Copilot CLI | 1.0.129 | yes | – |
| Qwen Code | 0.31.1 | yes | – |

Not tested yet: the harnesses themselves on Linux and macOS.

## License

[MIT](LICENSE)
