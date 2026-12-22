# Tandem 2.0.0

Tandem is now a Windows app. Extract the ZIP and open Tandem.exe.

- A setup wizard checks your computer, installs what is missing, connects your accounts, and tests everything for real.
- Choose any OpenAI or Claude model for planning, and any for coding.
- API keys are encrypted by Windows for your account.
- Conversations and settings now live in %APPDATA%\Tandem. Data from version 1.0 is copied over the first time you start.
- Settings can be exported, imported and reset without touching your conversations.
- The setup wizard can be run again from Settings at any time.

Known limits: 64-bit Windows 10 (1809) or newer. The app is not code-signed. ARM computers are untested.

## Since 2.0.0

- New: a Mac version (beta) for macOS 13 or newer, on Apple silicon and Intel.
- Stricter: in trusted folders, test commands that point outside the project, or change to your home folder first, now ask you.
- Tandem is open source under the MIT licence.
- One account per provider. To switch, sign out under Settings > Accounts, then sign in with the other account.
- Conversations, notes and settings stay, and old conversations continue with the new account.
- Signing out warns you about running work, and can wait for it.
- Tandem notices when another app changes the account, and asks before using it.
- A Codex session that is also open in the Codex app no longer stops your work. Tandem continues in a copy with the full history.
- When the coding AI reaches its usage limit, Tandem asks whether the planning AI should take over. Otherwise it waits and continues by itself after the reset, even if you are away.
