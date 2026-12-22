# Architecture

Tandem is an Electron app for Windows and macOS. Its main process starts the local server in a separate process and shows the page in a sandboxed window. The same server also runs from source with plain Node.

```
Desktop app (desktop/main.mjs): window, encrypted keys, folder picker, updates
   │ private channel                    │ per-start token
server/index.ts ── HTTP + Server-Sent Events ── web/ (React)
   ├─ setup.ts, install.ts, keys.ts, update.ts
   └─ orchestrator.ts ── state.ts, policy.ts
        ├─ manager.ts ── context/engine.ts
        └─ adapters/index.ts
             ├─ planner: astra.ts (codex exec) or claude-planner.ts (Agent SDK, no tools)
             └─ coder:   claude.ts (Agent SDK) or codex-coder.ts (codex app-server)
```

| File | Responsibility |
| --- | --- |
| `orchestrator.ts` | One `Run` per request: prepare, forward, answer questions, review, finish. Limits, stop, resume, queue |
| `manager.ts` | The planner's thread: what to send, what it already knows, token counts, thread rotation |
| `adapters/` | Everything specific to one provider. Both coders emit the same events and send every approval to `policy.ts` |
| `policy.ts` | What may run without asking. Plain code; no model is consulted |
| `accounts.ts` | Which account is connected to each provider, and whether it is still the one in use |
| `setup.ts` | The wizard's backend: checks, signing in and out, model lists, live test, reset, import and export |
| `integrations.ts`, `install.ts` | Pinned provider versions and their verified installation |
| `prompts.ts` | Planner instructions and reply schemas |
| `shared/names.ts` | What the two roles are called on screen, given the chosen models |

In the code and database, "astra" means the planning role and "claude" the coding role, whichever provider fills it.

## A request

1. **ANALYZING**: the project profile is rebuilt from disk and files relevant to the message are found.
2. **REFINING**: Astra returns a brief, a question for you, or a plain reply to small talk.
3. **WAITING_FOR_APPROVAL**: in Review mode only. If you edit the brief, your text becomes the request that Astra later checks against.
4. **FORWARDING_TO_CLAUDE**, **CLAUDE_EXECUTING**: Claude's text, tools and results are stored and streamed.
5. If Claude asks something with its question tool (Codex asks at the end of its turn, which step 7 handles), Astra classifies it. A and B (routine, reasonable choice) are answered. C and D (personal, sensitive) go to you, and the code enforces that whatever Astra says.
6. If Claude Code asks for permission, `policy.ts` decides between "allow" and "ask the user". Astra is never involved.
7. **ASTRA_REVIEWING**: Claude's turn has ended, which is not proof that the work is done. Astra compares its message with a record of files changed and commands that passed or failed, then finishes, replies to Claude, or asks you.

Loops are bounded by the reply limit, a check for repeated replies, and time limits.

## Usage limits

When the coding AI's usage is used up, the run ends as INTERRUPTED and `conversations.pause` records when to continue. The card is a question with a default: if nobody answers, work continues after the reset.

- `watchPauses` compares `resumeAt` with the clock every two seconds, so sleep and restarts don't matter. If it can't start, for example because the account is signed out, it tries again every two minutes. An unknown reset time means a try every 30 minutes.
- Switching lets the planning AI code in this conversation until the reset. Settings are not changed. It gets a new session with a summary, and so does the coding AI when it returns.
- Messages sent while waiting are queued.
- `awake.ts` stops the computer from sleeping through inactivity while a wait of under six hours, or the work after it, is in progress.

## Windows and Mac

The same code runs on both. What differs:

| | Windows | Mac |
| --- | --- | --- |
| Commands from Codex | PowerShell | zsh, shown as `Bash` |
| Reading files with commands | `policy.ts` recognises plain reads | Codex decides for itself which plain reads need no question. Everything it asks about goes to you, except routine test and build commands |
| Publisher check | Authenticode | `codesign`, with the publisher's Apple team id |
| Key storage | Windows data protection | A key in the Keychain |
| Staying awake | A PowerShell helper | `caffeinate` |
| Finding programs | `PATH` | `PATH` from the user's own shell, because apps opened from the Finder get a bare one |
| One copy at a time | Named pipe | Socket file, removed if nobody answers on it |
| Claude Code sign-in window | `cmd.exe` | A `.command` file opened in Terminal |
| App updates | In the app | By hand |

## Accounts

One account per provider, and switching is always sign out, then sign in. No request can replace a connected account.

- **Separate from data.** Credentials stay with the provider's program, or in the encrypted key store. `accounts.json` holds the connected account's name and an id. Signing out and in writes nothing to `tandem.db`, which `tests/accounts` checks row by row.
- **Signed out is a stored state** (`codexAuth` or `claudeAuth` is `none`). The adapters refuse to run then, whatever sign-in the program has.
- **Signing out** uses `codex logout` or `claude auth logout` and then asks the program again. If the account is still there, the sign-out has failed and says so. A saved key is deleted instead, and the program's own sign-in is left alone.
- **Identity** comes from Codex's `account/read` and `claude auth status`. A different account than the connected one blocks new work until the user decides.
- **Sessions carry their account.** `coder_account` and `planner_account` hold the id. If it differs when a request starts, the session id is dropped and `handoff` (coder) or `#compose` (planner) rebuilds the context from `history.ts`, the summary and the notes.
- **Running work** is reported by `busyWith`. A sign-out that waits holds back new requests, and runs before the queue continues.

## Decisions worth knowing

- **Astra has no tools.** Shell, web, plugins and MCP are switched off, the folder it runs in is empty, and it can only return JSON in a fixed shape. Text from files and from Claude is marked as data. If an injected instruction did sway Astra, it could change what Claude is told, but not approve an action.
- **Both programs' permission systems stay on.** Claude Code's bypass mode is disabled, and Codex runs with its `untrusted` approval policy. Read rules for credential files are enforced by Claude Code itself.
- **Files are the truth.** The project profile is never stored. Only notes, which you can delete, are remembered.
- **Token counts come from the CLIs.** Codex reports a running total per thread, so Tandem stores the difference. Only your prompt and the context size are estimates (characters divided by four), and they are labelled and left out of totals. The cost figure is Claude Code's own list-price estimate, not a charge on a subscription.
- **Saving tokens.** Astra gets the profile only when it changed, and a file excerpt only when that thread has not seen it. Both sessions are resumed, so earlier input is mostly served from cache. No comparison with working without Tandem has been measured, so none is claimed.
- **A crash loses little.** Messages are stored before they are shown. On start, anything mid-flight becomes INTERRUPTED and Claude's session can be resumed.

## Limits

- Redaction and secret-file rules catch common patterns, not every secret. An approved command can still print one.
- Recognised test and build scripts run whatever the project defines. That is why they need a trusted folder.
- Background processes that Claude starts end with the request.
- One request at a time per project.
- Astra's threads also appear in your Codex history, and Claude's sessions in Claude Code's. Deleting a conversation in Tandem does not delete those.

## Tests

`npm test` runs the unit tests. `npm run test:accounts` switches accounts back and forth on the real server with stand-in provider programs, and uses no quota. `npm run test:e2e` runs the scenarios against the real models in temporary folders. It uses your quota. [Building and distributing](DISTRIBUTION.md) lists the packaged-app tests.

## Settings and environment

Settings are in `settings.json` in the [data folder](INSTALLATION.md#where-things-are-kept) and are checked by `validateSettings` in `server/config.ts`. For development, `TANDEM_PORT` (4517 from source, 4617 in the app), `TANDEM_DATA`, `TANDEM_TOOLS`, `TANDEM_CODEX_PATH` and `TANDEM_CLAUDE_PATH` override the defaults. On a Mac, `TANDEM_TERMINAL` names the program that opens the Claude Code sign-in.
