# Accounts and keys

Tandem reaches each provider through that provider's own program: **Codex** for OpenAI and **Claude Code** for Claude. A suitable copy already on your computer is used. Otherwise the wizard installs one for Tandem only.

## OpenAI

- **Sign in with ChatGPT** opens OpenAI's page in your browser. Codex receives and stores the sign-in, so Codex elsewhere on this computer uses the same account. Your plan must include Codex.
- **API key** from [platform.openai.com](https://platform.openai.com/api-keys), billed by use. It is kept apart from any ChatGPT sign-in.

## Claude

- **API key** from [platform.claude.com](https://platform.claude.com/settings/keys), billed by use. This is the recommended way, because Anthropic asks apps built by others to use keys.
- **Claude Code's own sign-in.** If you already use Claude Code here, Tandem uses it. Otherwise **Open Claude Code** opens the unmodified program in its own window (Terminal on a Mac), where you sign in as it asks.

Anthropic does not let other developers offer Claude.ai sign-in inside their apps or route requests through other people's plans. Tandem has no Claude sign-in of its own for that reason. Whether starting Claude Code with a person's own plan is fine in a widely shared app is not clear-cut, so **ask Anthropic before distributing Tandem beyond friends**. API keys avoid the question.

## One account at a time

Each provider has exactly one connected account. OpenAI and Claude are independent, so changing one never affects the other.

To switch:

1. Open **Settings > Accounts** and choose **Sign Out** on the provider.
2. If something is running with that account, choose **Wait until it finishes** or **Stop the work and sign out**. Nothing is stopped without asking. Queued messages are kept.
3. When the card says **Disconnected**, sign in with the other account. Tandem then shows who is really connected.

**Nothing you made is lost.** Signing out removes only that provider's credentials. Conversations, messages, summaries, project notes, projects and settings are not changed. You can keep reading everything while disconnected.

**Old conversations continue.** A session made with one account is never opened with another. Your next message starts a new session in the same conversation, built from its summary, the latest messages, the files changed and the project notes. The new session doesn't know details beyond those until it reads the files again.

### Limits of the shared sign-in

- Codex and Claude Code each have one sign-in for your whole user account. **Signing out in Tandem also signs out that program everywhere else on this computer**, and signing in connects it everywhere. An API key saved in Tandem is separate: signing out removes only Tandem's copy.
- If another app changes the account, Tandem shows **Account changed** and starts nothing until you confirm the new account or sign out. It checks before a request, at most a minute after the last check, so a change in the middle of a request may be noticed late.
- After you sign out in Tandem, it stays signed out, even if another app signs in again.
- Your browser may still remember the earlier account and reuse it. Check the name on the sign-in page, and the name Tandem shows afterwards.
- Credentials set through environment variables, such as `ANTHROPIC_API_KEY`, can't be signed out by Tandem. It says so and doesn't use them unless you choose them.

**Verify Connection** checks who is signed in and that your chosen models are offered. For OpenAI accounts and for API keys the provider itself is asked. For a Claude Code sign-in only a real message proves it, so run the setup test if in doubt.

## Good to know

- A key is checked with its provider before it is saved, without using credit.
- Codex and Claude Code installed by Tandem stay at the version Tandem was tested with. When a newer Tandem expects another version, the provider's card offers it. Nothing is updated silently.
- **Technical details** on each card has check again and repair.
- The wizard never turns off either program's own security.
