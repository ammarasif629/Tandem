<div align="center">

<img src="web/public/icon.svg" alt="" width="88">

# Tandem

**Two AI models, one development workspace. One plans, one builds.**

![Version 2.0.0](https://img.shields.io/badge/version-2.0.0-8fb8ff)
![Windows 10 and 11, x64](https://img.shields.io/badge/Windows-10%20%7C%2011%20x64-e39a6f)
![macOS 13 or newer, beta](https://img.shields.io/badge/macOS-13%2B%20beta-e39a6f)
![Node 24 or newer](https://img.shields.io/badge/Node-%E2%89%A5%2024-5fa04e)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
[![MIT licence](https://img.shields.io/badge/licence-MIT-6fbf8b)](LICENSE)

[Get started](#get-started) · [How it works](#how-it-works) · [Safety](#safety-and-privacy) · [Development](#development) · [Documentation](#documentation)

</div>

![Tandem's welcome screen](docs/images/1-welcome.png)

Tandem is a desktop app for Windows and Mac that pairs two AI models on your code. You describe what you want in everyday words. A **planning AI** turns that into clear instructions, answers routine questions and checks the result. A **coding AI** does the work in your project folder. You are asked only when a decision is really yours.

You choose which OpenAI or Claude model does each job, and you connect your own accounts.

## Features

- **Any pairing.** Use OpenAI for planning and Claude for coding, the reverse, or one provider for both.
- **Results are checked.** The planning AI compares what the coding AI says with a record of the files changed and the commands that passed or failed.
- **Approvals are enforced by code.** Neither model can approve a risky action.
- **Usage limits don't lose work.** When the coding AI runs out, Tandem waits and continues after the reset, or lets the planning AI take over if you choose that.
- **Conversations survive.** History stays on your computer. Interrupted work can be resumed, and switching accounts keeps everything.
- **Guided setup.** A wizard installs what is missing, connects your accounts and runs a real test.

## Get started

**You need** 64-bit Windows 10 (version 1809) or newer, or macOS 13 or newer, with 4 GB of memory, about 3 GB of free disk space, and an OpenAI or Claude account. Administrator rights and other software are not needed.

**Windows**

1. Download `Tandem-2.0.0-win-x64.zip` from [Releases](../../releases) and extract it to a folder you will keep.
2. Open that folder and double-click **Tandem.exe**.
3. Follow the setup wizard. It takes about ten minutes.
4. Choose a project folder and say what you'd like to build.

**Mac (beta)**

1. Download the `mac-arm64` ZIP for Apple silicon, or `mac-x64` for Intel, and extract it. If there isn't one yet, [build it](docs/DISTRIBUTION.md).
2. Drag **Tandem** into Applications and open it.
3. Follow the setup wizard, as above.

> [!NOTE]
> Tandem is not code-signed, so Windows and macOS warn you the first time. [Installation](docs/INSTALLATION.md) explains what to do and how to verify your download.

The wizard finishes by having both models complete a small task together:

![The setup test, with all seven checks passed](docs/images/11-tested.png)

## How it works

```mermaid
flowchart LR
    You([You]) -->|request| P[Planning AI]
    P -->|clear instructions| C[Coding AI]
    C -->|questions and results| P
    C -->|asks permission| R{Safety rules}
    R -->|allowed| F[(Project folder)]
    R -->|needs a decision| You
    P -->|answer or personal decision| You
```

Pick how much you want to be involved, for each conversation:

| Working style | What happens |
| --- | --- |
| **Fully autonomous** | Instructions are written and sent straight away |
| **Review before forwarding** | You check and edit the instructions first |
| **Direct coding** | Your exact words go to the coding AI |

| Shortcut | Action |
| --- | --- |
| `Enter` | Send |
| `Shift+Enter` | New line |
| `Ctrl+B` | Show or hide the sidebar |
| `Ctrl+I` | Show or hide the details panel |

On a Mac, use `⌘` instead of `Ctrl`.

## Safety and privacy

| Action | Rule |
| --- | --- |
| Reading and editing ordinary files in the project folder | Allowed |
| Recognised test and build commands | Allowed only in folders you trust |
| Deleting, installing, deploying, network access, credential files, anything outside the project folder | Needs your approval |

- **API keys** are encrypted for your user account, by Windows or with your Mac's Keychain.
- **No analytics or tracking.** Your messages, relevant project content and command output go to the providers you connect.
- **Verified downloads.** Codex and Claude Code are checked against built-in checksums and their publishers' signatures.

Trust a folder only if you wrote or checked its code, because its scripts can do anything you can. [Security and privacy](docs/SECURITY.md) has the full details and the known limits.

## Development

Running from source needs Windows or macOS, and [Node.js](https://nodejs.org) 24 or newer.

```powershell
npm ci
npm start
```

This builds the interface, starts the local server and opens Tandem. `npm stop` stops it. API keys can be saved only in the packaged app, so sign in with an account when running from source.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check types |
| `npm test` | Unit tests |
| `npm run test:accounts` | Account and usage-limit tests with stand-in providers. Uses no quota |
| `npm run test:e2e` | Full scenarios with real models. **Uses your quota** |
| `npm run package` | Build the app folder, ZIP and checksum in `release/` |

### Project structure

```text
desktop/   Electron shell: window, encrypted keys, updates
server/    Local server: orchestration, safety rules, storage
  adapters/  Everything specific to OpenAI or Claude
  context/   Finds relevant project files and filters secrets
web/       React interface
shared/    Types used by the server and the interface
scripts/   Start, package and release tools
tests/     Unit, account, end-to-end and packaged-app tests
docs/      Guides
```

Built with Electron, React, TypeScript, Vite and SQLite. [Architecture](docs/ARCHITECTURE.md) covers the design and the reasons behind it.

## Documentation

| Guide | Covers |
| --- | --- |
| [Installation](docs/INSTALLATION.md) | Installing, updating and removing Tandem |
| [Setup wizard](docs/FIRST_RUN_WIZARD.md) | Every step, with pictures |
| [Choosing models](docs/MODEL_SELECTION.md) | Which AI suits which job |
| [Accounts and keys](docs/PROVIDER_CONFIGURATION.md) | Connecting providers and switching accounts |
| [Security and privacy](docs/SECURITY.md) | What Tandem can do and what it sends |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Common problems and fixes |
| [Architecture](docs/ARCHITECTURE.md) | How the code is organised |
| [Building and distributing](docs/DISTRIBUTION.md) | Packaging, updates, and what has been tested |
| [Release notes](RELEASE_NOTES.md) | What changed |

## Contributing

Bug reports and pull requests are welcome. Start with the [contributing guide](CONTRIBUTING.md). Report security problems privately, as described in the [security policy](SECURITY.md).

## Known limits

- The Mac version is new and has had little real use. Its updates are installed by hand.
- Windows on ARM is untested, and there is no Linux version.
- One request runs at a time in each project.
- Secret filtering catches common patterns, not every secret.

## Licence

Tandem's own code is available under the [MIT licence](LICENSE). Notices for the third-party software it includes ship with the app in `THIRD-PARTY-NOTICES.txt`.

Tandem is an independent project. It is not affiliated with or endorsed by OpenAI or Anthropic.
