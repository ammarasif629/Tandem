# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, open an issue first so the approach can be agreed before you write it.

## Set up

You need Windows or macOS, and Node.js 24 or newer.

```powershell
npm ci
npm start
```

[Architecture](docs/ARCHITECTURE.md) explains how the parts fit together.

## Before you open a pull request

```powershell
npm run typecheck
npm test
npm run test:accounts
npm run build
```

These use no provider quota, and GitHub runs them on Windows and macOS for every pull request. `npm run test:e2e` uses real models and **your own quota**. Run it if you changed how Tandem talks to a provider, and say in the pull request whether you did.

- Keep each pull request to one change.
- Add or update a test when behaviour changes.
- Update the guides in `docs/` when something users see changes.
- Changes to `server/policy.ts` decide what runs without asking. Explain why the change is safe, and test what must still be refused.
- Never commit keys, sign-ins or files from Tandem's data folder.

Contributions are licensed under the [MIT licence](LICENSE). Report security problems as described in the [security policy](SECURITY.md), not in an issue.
