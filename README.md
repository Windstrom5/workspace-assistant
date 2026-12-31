# Workspace Assistant

A desktop app for Windows and macOS that puts coding agents in one window: chats sorted by project folder, permission cards, and a small 3D room with a character that shows what the agent is doing.

![A chat with a permission card on the left and the 3D room on the right](docs/permission.png)

*The agent asks before it runs a command, and the character waits for your answer.*

## Features

- **Four agents, one window:** Claude Code, Codex, OpenCode and Gemini CLI. Pick one per chat.
- **Chats by project folder:** each chat shows whether it is working, needs an answer or is finished.
- **Permission cards:** allow once, allow and don't ask again, or deny.
- **3D room:** Pico, the built-in character, shows what the agent is doing. You can hide the room or use your own model.
- **Own sign-ins:** nothing is taken from the agents you already use on this computer.

| Finished | Settings |
|---|---|
| ![The same chat after the command was allowed](docs/finished.png) | ![Theme, accounts, character name and personality](docs/settings.png) |

The pictures come from the automatic window test on macOS, which uses a stand-in agent.

## Status

First version. The automatic tests pass on Windows and macOS, including one that opens the real window. They use stand-in agents; it has not been tried with real accounts yet.

## Agents

It runs the agents installed on your computer. The app starts empty and keeps its own sign-ins: it does not use the accounts, settings or chats you already have in those agents. Sign in once under **Settings > Accounts**, which opens a terminal; the app never sees your password.

| Agent | Install |
|---|---|
| Claude Code | `irm https://claude.ai/install.ps1 \| iex` (Windows), `curl -fsSL https://claude.ai/install.sh \| bash` (macOS) |
| Codex | `npm install -g @openai/codex` |
| OpenCode | `npm install -g opencode-ai` |
| Gemini CLI | `npm install -g @google/gemini-cli` |

## Install

Installers are made on request: open **Actions > Build**, press **Run workflow**, and download the installer at the bottom of the finished run. The installers are not signed, so Windows and macOS warn before the first start.

## Use

1. **Add project folder**, then press **+** beside it.
2. Pick an agent and a model below the message box. The agent can be changed until the first message.
3. The agent asks before it runs commands or edits files. "Edit files without asking" covers edits in the project folder only.

In **Settings** you can change the theme, the character's name and personality, and use your own 3D model (`.glb` or `.vrm`). The model stays on your computer.

Rules in a project's own agent settings (for example `.claude/settings.json`) still apply, so a command allowed there is not asked about.

## What is stored

Chats, settings and each agent's own sign-in are files in the app's data folder (`%APPDATA%\Workspace Assistant` on Windows, `~/Library/Application Support/Workspace Assistant` on macOS). The app sends nothing anywhere itself; the agents talk to their own services.

## Develop

Needs Node.js 22.

```
npm install
npm start
npm test        # drivers and helpers, with stand-in agents
npm run smoke   # the real window with a stand-in agent; pictures go to smoke/
npm run dist    # an installer for this computer
```
