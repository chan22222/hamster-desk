# Hamster Desk

[![release](https://img.shields.io/github/v/release/chan22222/hamster-desk?label=release)](https://github.com/chan22222/hamster-desk/releases/latest) [![license](https://img.shields.io/github/license/chan22222/hamster-desk)](LICENSE)

A Windows terminal for people who use Claude Code. Read what Claude changed right next to the terminal, leave comments on the lines that bother you, and hand them back. Your subagents show up as hamsters and work at their desks.

[한국어](README.ko.md) · [Download](https://github.com/chan22222/hamster-desk/releases/latest) · [All features (Korean)](docs/features.md) · [Changelog (Korean)](CHANGELOG.md)

![Picking three lines in cart.ts, writing a comment and handing it to Claude's prompt](docs/images/review.en.webp)

## The annoyances it fixes

- You switch to your editor to see what Claude changed, then come back and retype file names and line numbers.
- You start a few subagents and lose track of who is doing what.
- You look at another window while Claude has been sitting on a permission prompt for ten minutes.

## Comment on the diff

`Ctrl+Shift+G` opens everything uncommitted beside the terminal. Click a line number and write what you want changed. Hold `Shift` to pick a range. When you are done, put all your comments into Claude's prompt at once. The file path, line numbers and the code itself go along, so you never have to explain where you mean. Claude Code folds longer pastes into `[Pasted text]`; it is all in there.

You press Enter yourself. The app never sends anything for you, and it never touches your files or your git state.

## See who is doing what

![Subagent hamsters walking into the office and sitting down](docs/images/office.en.webp)

The sidebar lists each agent with its current task, model and elapsed time. The office can stay small above that list, open up large above or beside the terminal, or be switched off. It stops drawing soon after everyone is done.

With the large office you can pick up a hamster and throw it. This is not useful.

## Know when it is waiting

<img src="docs/images/notify-window.en.png" width="392" alt="Notification cards for a permission request, a finished turn and a question">

If the window is in the background when Claude asks for permission, asks a question or finishes, a card appears in the corner. Click it to go to that tab.

## Also in there

| | |
|---|---|
| Accounts | A different account per tab, even two accounts side by side in one folder |
| Usage | How much of the 5-hour and weekly limits is gone, and when they reset |
| Model and effort | The list your installed Claude Code reports, so new models show up without an app update |
| Past conversations | Pick one and continue it in a new tab |
| File browser | Open a terminal in the folder you are looking at, or press `@` next to a file to put it in Claude's prompt |
| Mini mode | A small always-on-top window |
| Languages | 한국어, English, 日本語, 中文, Español, Deutsch, Français, Português, Русский |

## Install

1. Install [Claude Code](https://claude.com/claude-code) first.
2. Download `Hamster-Desk-Setup-<version>.exe` from the [latest release](https://github.com/chan22222/hamster-desk/releases/latest) and run it. No admin rights needed.
3. Type `claude` in the terminal, as always.

The app is not code-signed, so Windows shows "Windows protected your PC" the first time. Choose `More info`, then `Run anyway`. If you would rather not, [run it from source](#run-from-source). The app tells you when there is a new version.

## Your settings and data

It does not wrap or intercept the CLI. No hooks, no proxy, no API key. It reads the records Claude Code already leaves on disk and draws the screen from those. Your login stays as it is.

The app writes two things under `~/.claude`:

- One block at the end of `CLAUDE.md`, telling Claude to give work that splits up to subagents. **This is on from the start.** Turn off `Multi-agent` in the session bar and that block is removed, nothing else.
- The status line in `settings.json`, only if you press `Link usage`.

The effort buttons type `/effort` into the terminal for you. Claude Code also saves that value as the default for new sessions.

The app itself connects to two places: GitHub, to check for app updates, and npm, to check the latest Claude Code version. It collects no usage statistics. Two features spend tokens, bubble summaries and the 5-hour window auto-start. Both are off until you turn them on.

## What it does not do yet

- Windows only.
- It reads Claude Code's internal record format. If that changes a lot, the agent display may be off until the app catches up. The terminal keeps working either way.

## Run from source

Tested with Node 24.

```bash
git clone https://github.com/chan22222/hamster-desk.git
cd hamster-desk
npm install
npm run build:vite
npx electron .
```

Use `npm run dev` while you are changing things. Built with Electron, React, xterm.js, node-pty and three.js.

## Contributing

Bugs and wishes go in [Issues](https://github.com/chan22222/hamster-desk/issues). English is fine. The developer docs are in Korean: [CONTRIBUTING.md](CONTRIBUTING.md) first, then [architecture](docs/architecture.md), [design notes](docs/design-notes.md) and [building and testing](docs/development.md).

## License

[Apache-2.0](LICENSE). An unofficial project, not affiliated with Anthropic.
