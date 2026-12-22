# Installation

## Windows

You need 64-bit Windows 10 (version 1809) or newer, 4 GB of memory (8 GB is more comfortable), about 3 GB of free disk space during setup, and an OpenAI or Claude account. You do not need administrator rights or any other software.

1. Right-click `Tandem-2.0.0-win-x64.zip`, choose **Extract All**, and pick a folder you will keep, such as Documents.
2. Open the extracted folder and double-click **Tandem.exe**.
3. Follow the [setup wizard](FIRST_RUN_WIZARD.md).

**"Windows protected your PC"** appears because Tandem is not signed with a paid certificate. If you trust the person you got it from, choose **More info**, then **Run anyway**. If your computer uses Smart App Control, Windows may block unsigned apps with no way around it.

To check the file first, run `Get-FileHash Tandem-2.0.0-win-x64.zip` in PowerShell and compare it with the `.sha256.txt` file next to the ZIP.

## Mac (beta)

You need macOS 13 (Ventura) or newer, and otherwise the same as on Windows.

1. Download the ZIP for your Mac: `mac-arm64` for Apple silicon (M1 and later), `mac-x64` for Intel. **About This Mac** in the Apple menu shows which you have.
2. Double-click the ZIP, then drag **Tandem** into Applications.
3. Open it. macOS says it can't check the app, because Tandem is not registered with Apple. If you trust where you got it, open **System Settings > Privacy & Security**, scroll down and choose **Open Anyway**.
4. Follow the [setup wizard](FIRST_RUN_WIZARD.md).

To check the file first, run `shasum -a 256` followed by the ZIP's name in Terminal, and compare the result with the `.sha256.txt` file.

macOS may ask whether Tandem may use folders such as Documents, which it needs only for projects you keep there. After you save an API key it may ask about "Tandem Safe Storage", the Keychain entry that encrypts the key.

## Where things are kept

| Folder | Contents |
| --- | --- |
| Where you extracted it | The app only. Nothing personal |
| `%APPDATA%\Tandem` | `settings.json`, `tandem.db` (projects and conversations), `secrets` (encrypted keys), `logs` |
| `%LOCALAPPDATA%\Tandem` | `tools` (Codex and Claude Code, if Tandem installed them) and `cache` |

On a Mac everything is in `~/Library/Application Support/Tandem`, with `tools` and `cache` in its `local` folder.

## Updating

Close Tandem, delete the old app folder and extract the new ZIP. Your data stays. If your copy was built with an update address, **Settings > Updates** does this for you on Windows. On a Mac, replace the app in Applications.

Conversations from version 1.0 are copied over on first start. The old file is left where it was.

## Removing

Delete the app folder. To delete your data as well, delete the `Tandem` folders above. A sign-in made with ChatGPT or in Claude Code belongs to those programs and stays in `.codex` and `.claude` in your user folder.
