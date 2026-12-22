# Security and privacy

## What leaves your computer

Your messages, relevant parts of the project, and command output go to the providers you connected, through their own programs. Tandem also contacts the npm registry to download those programs, the provider to check a key, and an update address if the copy was built with one. There are no analytics or tracking. The providers' own programs follow their own privacy settings.

## Accounts and keys

- Tandem never asks for a password.
- One account per provider is connected at a time. Tandem stores its name (usually an email address) in `accounts.json`, to notice when another app changes it.
- Signing out uses the provider program's own command, or deletes the saved key. It never touches the other provider or your conversations.
- API keys are encrypted for your user account, with Windows' data protection or with a key in the Mac's Keychain. Software running as you may still be able to have them decrypted.
- A key goes only to its own provider's program and web address. It is never in exported settings, logs or the app folder.
- Claude Code receives its key as an environment variable, so commands you approve for it could read that key.

## What the AIs may do

| | |
| --- | --- |
| Without asking | Read and edit files in the project folder. In folders you trust, run recognised test and build scripts |
| Always asks you | Deleting, installing, deploying, network use, credential files, tool settings, and anything outside the folder |

- These rules are ordinary code (`server/policy.ts`). Neither AI can approve an action.
- The planning AI has no tools.
- Claude Code's permission system stays on and its bypass mode is disabled. Codex asks before every command and change that is not plainly read-only. Commands you approve run in Codex's own sandbox, with network access.
- Files such as `.env` are left out of what Tandem sends, and text that looks like a key is removed. This catches common patterns, not everything.
- **Trust a folder only if you wrote or checked its code.** Its scripts can do anything you can.

## Installing and updating

- Downloads come from fixed addresses at the official npm registry. The SHA-512 checksum is built into Tandem, and the publisher's Windows or Apple signature (OpenAI or Anthropic) must be valid. Otherwise the file is deleted.
- Nothing needs administrator rights, and Tandem never asks for them.
- App updates must be signed with the publisher's private key and match a checksum. If replacing the app fails, the old copy is put back.

## The app itself

The page runs in a sandboxed window without access to the rest of the computer. The local server listens only on this computer and requires a secret that is new at every start.

**Not covered:** Tandem is not code-signed by a known publisher, so neither Windows nor macOS can confirm who made it.
