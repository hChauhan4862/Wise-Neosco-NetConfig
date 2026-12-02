# Contributing to Wise Neosco NetConfig

Thanks for helping. Bug reports, switch transcripts, fixes and ideas are all welcome.
By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bugs and ideas:** open an [issue](../../issues/new/choose) first, so we can agree on the approach before you spend time on code.
- **Security problems:** do not open a public issue. See [SECURITY.md](SECURITY.md).
- **A switch model or firmware that does not work:** use the *Switch / CLI support* issue form and attach the console output it asks for. Real transcripts are the most useful thing you can send.

> **Never post real data.** Before you paste a transcript, an Excel file or a screenshot, remove
> passwords, usernames, serial numbers, IP plans, hostnames and customer or site names.

## Set up

You need Node.js 22, pnpm 12 (`corepack enable` picks the version in `package.json`), and (for the desktop app) Rust stable plus the
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```bash
pnpm install
pnpm dev            # web app at http://localhost:1430 (Chrome or Edge for the serial console)
pnpm tauri dev      # desktop app
```

## Where things live

| Path | What |
|---|---|
| `src/core` | Everything that does not touch the screen or the OS: data model, validation, Excel, history, encryption, the switch CLI session, config parsing, comparison and generation. Shared by web and desktop. |
| `src/platform` | Storage and connections per platform (IndexedDB + Web Serial in the browser, Tauri commands on the desktop). |
| `src/ui` | React screens and components. |
| `src-tauri` | Desktop (Rust): SQLite storage, serial ports, SSH and Telnet, updater. |
| `scripts` | Release helpers. |

## Making a change

1. Fork, then create a branch from `main` (`fix/…`, `feat/…`, `docs/…`).
2. Keep the change focused: one pull request per fix or feature.
3. Add or update tests in `src/core/*.test.ts` (or Rust tests in `src-tauri`) for anything in `src/core` or `src-tauri`.
4. Run the same checks as CI:

   ```bash
   pnpm typecheck
   pnpm test
   pnpm build
   cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo test
   ```

5. For UI changes, check narrow and wide windows (a phone width up to a 2560 px screen) in both light and dark mode, and attach screenshots to the pull request.
6. Open the pull request and fill in the template.

### Commands sent to switches

Anything that sends commands to a switch must be safe on real hardware:

- show the full command list to the user before it is sent;
- stop at the first line the switch rejects;
- never apply a configuration to a switch whose model, serial number or command family does not match the inventory;
- include a test with a real (anonymised) transcript of the model you changed.

### Style

- TypeScript is strict; no `any` without a reason in a comment.
- Follow the formatting and naming of the code around your change.
- User-facing text: short, plain sentences that say what to do.
- Commit messages: imperative mood, what changed and why (for example `Clear the console with Cmd/Ctrl+K`).

## Releases

Maintainers release with `scripts/release.sh <version>`; see the README. Contributors do not need to bump versions.

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).
