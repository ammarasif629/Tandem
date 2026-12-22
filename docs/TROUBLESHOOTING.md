# Troubleshooting

| Problem | What to do |
| --- | --- |
| "Windows protected your PC" | See [Installation](INSTALLATION.md). Expected for unsigned apps |
| macOS says it can't check Tandem | See [Installation](INSTALLATION.md#mac-beta). Expected for apps not registered with Apple |
| On a Mac, a command such as `node` is not found | Tandem uses the `PATH` your own shell sets. Check that the command works in a new Terminal window, then restart Tandem |
| A check says Missing | The line below it says what to fix. Then **Check again** |
| A download fails or stops | Check your connection and **Try again**. Work and school networks may block `registry.npmjs.org` |
| "Does not match the version Tandem was tested with" | The file was altered or damaged on the way. Try another network |
| Installed "but would not start" | Security software may be blocking it. Allow it, then **Repair by installing again** under Technical details |
| Sign-in page finished but Tandem still waits | **Cancel**, then sign in again. The page must be opened on this computer |
| Claude Code sign-in not noticed | Finish signing in inside the Claude Code window, then **Check again** |
| "Only one account can be connected at a time" | **Sign Out** first. See [Accounts and keys](PROVIDER_CONFIGURATION.md) |
| "Account changed" | Another app switched the shared sign-in. Choose **Use this account** or **Sign Out** |
| The old account came back after signing in | The browser reused it. Sign out in Tandem and on the provider's website, then sign in again |
| Codex or Claude Code is signed out elsewhere too | Expected. Each has one sign-in per Windows account |
| The coding AI "has reached its usage limit" | Switch to the planning AI, or do nothing: work continues by itself after the reset. Keep Tandem open and the computer on |
| The planning AI reached its limit | Wait for the reset, choose another model, or use an API key |
| "No credit left" | Add credit on the provider's website |
| "This model is not available for your account" | Choose another one. Being listed is no guarantee |
| It keeps asking to run tests | Trust the project folder (book icon). Other commands still ask |
| "Another conversation is already working in this project" | Wait for it or stop it |
| A run stopped or failed | **Resume** or **Try again** continues it |
| "Codex continues in a copy" | The Codex app had the same session open. Nothing is lost, and Tandem uses the copy from then on |
| "Tandem is already open" | Another copy uses the same data. Close it, including one started with `Start Tandem.cmd` |
| Codex says PowerShell blocked `npm` | A Windows setting. Codex normally switches to `npm.cmd` by itself |

**Nothing helps?** Use **Settings > Run Setup Wizard Again**, or extract the ZIP into a new folder. Your data is kept.

The log is `%APPDATA%\Tandem\logs\tandem.log`. On a Mac, it is `~/Library/Application Support/Tandem/logs/tandem.log`. Read it before sharing it. To back up, copy the folder that holds `logs` while Tandem is closed. Saved keys only work on the same user account.
