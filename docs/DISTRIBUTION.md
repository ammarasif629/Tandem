# Building and distributing

```
npm install
npm run package
```

This creates, in `release/`, the app folder, the ZIP and its SHA-256, for the kind of computer it runs on. It needs Node 24 or newer. **Send people the ZIP**.

A Mac app can only be built on a Mac. It is built for that Mac's processor, or for the one you name: `npm run package -- arm64` or `npm run package -- x64`.

**Without a Mac,** use GitHub: **Actions > Package > Run workflow** builds the app for Windows and both kinds of Mac, opens each one, and has it install Codex and Claude Code. The ZIPs are attached to the finished run.

The package holds Electron, the bundled server and interface, and licence notices. Codex and Claude Code are not included. Claude Code is not open source, so each person downloads it from Anthropic's package.

## Before wider distribution

- **Code signing.** Tandem.exe is unsigned. Sign it (for example with Azure Trusted Signing) before zipping to avoid SmartScreen and Smart App Control. The Mac app has only an ad-hoc signature. Avoiding the macOS warning needs a paid Apple Developer account, a Developer ID signature with the hardened runtime, and notarization, which `scripts/package.mjs` does not do yet.
- **Provider terms.** See the Claude section in [Accounts and keys](PROVIDER_CONFIGURATION.md). OpenAI documents Codex's app interface and sign-in, but does not say whether apps from others may use it, so ask there too.

## Automatic updates

Windows only. Off unless you set them up, because they need a web address you control.

1. `npm run release:key -- C:\safe\tandem-key.pem` creates the signing key. Keep it private and backed up.
2. Package with `TANDEM_UPDATE_FEED` (the https address of `update.json`) and the printed `TANDEM_UPDATE_KEY`.
3. For each release, raise `version` in `package.json`, package, then run `npm run release:sign -- <key> <zip> <https address of the zip>`. Upload the ZIP and `update.json`.

## New Codex or Claude Code versions

`npm run integrations -- <codex> <claude>` prints addresses and checksums. Put them in `server/integrations.ts`, run every test, then release.

## Tests

| Command | Covers |
| --- | --- |
| `npm test` | Rules, settings, migration, refused downloads, update signatures |
| `npm run test:accounts` | Switching accounts, with stand-in provider programs. No quota |
| `npm run test:e2e` | Real models in temporary folders. Uses quota |
| `node tests/packaged/smoke.mjs <app>` | Windows or Mac: opens the app, checks the system, and really installs Codex and Claude Code. No account needed |
| `node tests/packaged/first-run.mjs <exe> <empty folder>` | First start with nothing installed |
| `node tests/packaged/signed-in.mjs <exe> <same folder> <your user folder>` | The rest of the wizard, using your sign-ins |
| `node tests/packaged/update.mjs ...` | Replacing one packaged version with another |

## What was verified on a Mac

**Nothing has run on a real Mac yet.** The unit and account tests pass on Linux with the Mac code paths switched on, which covers stopping programs, the single-copy lock, file rules and account switching with stand-in programs. The pinned Mac downloads were checked for their checksums, publisher and minimum macOS version, but not started. The GitHub workflows are the first real test. After that, a person still needs to try signing in, saving an API key, a real request, and closing the lid during a wait.

## What was verified for 2.0.0 on Windows

On one Windows 11 Home PC (build 26300, x64), using the packaged Tandem.exe extracted from the ZIP:

- **Isolated first start.** `PATH` held only Windows' own folders, and the user, app data and temp folders were new and empty. No Node, npm, Python, Git, Codex, Claude Code, sign-in or Tandem data was visible. The app opened, checked the system, downloaded and verified both programs, rejected invalid keys, and resumed at the same step after a restart.
- **The rest of the wizard**, with that PC's existing sign-ins: model lists, all seven live test stages, preferences, launch, a real request, setup again, and a reset that kept conversations.
- **Update** from a 2.0.0 test build to 2.0.1 through a local address, including refusal of altered update information.

**Account switching** was added after that package was built. It was tested from source with stand-in programs, and the real Codex and Claude Code logout commands were tested with made-up sign-ins in empty profiles.

**Not verified:**

- Switching between two real accounts of the same provider, and account switching in the packaged app.
- A separate computer or virtual machine. Windows Home has no Sandbox. The isolation above shares the same Windows installation, so a system file missing elsewhere would not show up.
- A person completing a browser sign-in from the wizard. Tandem was seen getting a real OpenAI address and cancelling it. Claude Code was seen starting in its own window (from a source run, with an empty profile), but no sign-in was finished there.
- A valid API key. Invalid keys were tested against both providers, and encrypted storage was tested with a dummy value.
- Windows 10, ARM computers, and SmartScreen or Smart App Control on a downloaded copy.
