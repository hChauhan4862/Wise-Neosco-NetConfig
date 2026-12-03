<div align="center">

<img src="assets/icon.svg" width="72" height="72" alt="Wise Neosco NetConfig logo">

# Wise Neosco NetConfig

**Plan, document and configure Cisco switches for a whole site, from one inventory.**
In the browser or as a desktop app for macOS, Windows and Linux.

[![CI](https://github.com/hChauhan4862/wise-neosco-netconfig/actions/workflows/ci.yml/badge.svg)](https://github.com/hChauhan4862/wise-neosco-netconfig/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/hChauhan4862/wise-neosco-netconfig?label=release)](https://github.com/hChauhan4862/wise-neosco-netconfig/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[**Open the web app**](https://hchauhan4862.github.io/wise-neosco-netconfig/) · [**Download**](https://github.com/hChauhan4862/wise-neosco-netconfig/releases/latest) · [Report a bug](https://github.com/hChauhan4862/wise-neosco-netconfig/issues/new/choose) · [Contribute](CONTRIBUTING.md)

</div>

---

## What it does

Wise Neosco NetConfig keeps a site's network in one place (VLANs, switches, ports, uplinks, connected devices and logins) and uses that inventory to set up and check the real switches over the console cable, SSH or Telnet.

- **Inventory** with checks as you type: duplicate or out-of-subnet IPs, overlapping subnets, unknown VLANs, ports a model does not have, fiber on a copper port, PoE budget, peer links that do not match on both ends, and more.
- **Excel in and out.** Export one formatted workbook with drop-downs and a Read Me sheet; edit it in Excel; import it back and review every new (green), changed (amber) and removed (red) row before anything is saved.
- **Diagram** of switches and endpoints by location. Devices drawn compact, detailed, as their real front panel (Catalyst 9000, 2960-X, 1000, 1200/1300, Business 250/350) or panel + details; end devices hang under their switch in port order, cables end at their port with the port name along the cable, link LEDs and VLAN colours. Edit mode adds, moves, cables and deletes devices (moves are saved as one History version). Export PNG, PDF or Excel.
- **Connect** over USB / serial console (auto baud rate), SSH or Telnet, with a built-in terminal.
- **Read, compare and apply.** Read a switch's running configuration, see it as tables, compare it with the inventory, then review the exact commands and apply only the differences and save. A switch whose model, serial number or command family does not match is never configured.
- **Advanced actions.** From the same panel: sync the switch clock, change its login to an inventory credential (the new login is proven before an old user is deleted), or factory reset it. Both destructive actions ask for the app password; a reset leaves the switch at the factory `cisco / cisco` login.
- **Debug logs.** Optional detailed log of pages, clicks, choices, dialogs and every console byte, with known passwords masked. Kept at 10 MB in the browser; on the desktop, 100 MB files up to 5 GB. Save it from Settings when reporting a problem.
- **First login done for you.** A factory-new Catalyst 1300 forces a new username and password; the app sets the credential marked *Use for Reset* (checked against all Catalyst 1300 password rules).
- **History.** A version is saved before every change, showing exactly what each action changed; export or restore any version.
- **Private by design.** No server and no account: everything is encrypted with your password and stays in the browser or on the computer.

### Supported switches

Cisco Catalyst 1300 (CBS-style CLI) and Catalyst 9300X (IOS-XE), including their port layouts. Other models can be added to the Models list; tell us about firmware that behaves differently with the [Switch / CLI support](https://github.com/hChauhan4862/wise-neosco-netconfig/issues/new?template=switch_support.yml) form.

## Get it

| | Web app | Desktop app |
|---|---|---|
| **Get it** | [hchauhan4862.github.io/wise-neosco-netconfig](https://hchauhan4862.github.io/wise-neosco-netconfig/) | [Latest release](https://github.com/hChauhan4862/wise-neosco-netconfig/releases/latest): macOS `.dmg` (Apple Silicon and Intel), Windows `.msi` / `.exe`, Linux `.AppImage` / `.deb` / `.rpm` |
| **Data** | Browser storage of that browser profile (IndexedDB) | SQLite file in the app data folder |
| **USB / serial console** | Chrome or Edge on a computer (Web Serial) | ✓ all platforms |
| **SSH / Telnet** | Not possible in a browser | ✓ |
| **Updates** | Always the latest version | Built in: Settings → Updates (signed) |

The desktop builds are not code-signed yet. The [release notes](.github/release-notes.md) explain how to open them the first time on macOS and Windows, and the drivers and permissions the serial console needs.

## Quick start

1. Open the app and **set a password**. It encrypts all data and cannot be recovered: forgetting it means erasing everything and importing your Excel backup.
2. Create a site, then fill the inventory in the app or **Import / Export → Download template**, fill it in Excel, and import it.
3. Add your logins under **Inventory → Credentials** and mark one **Use for Reset** for new switches.
4. **Connect**: choose the port (or the IP for SSH), then *Connect*. The app waits while a switch is still starting, and when the device asks for a login you pick the credential in a popup (or choose one on the form to use automatically). A new login that a factory-new switch requires is only set after you confirm it. The app then reads the configuration and offers only the inventory switches of the connected model to pick from.
5. Open **Compare**, review the commands, **Apply**. Export Excel regularly: it is your backup.

## Security

- Every stored record is encrypted with AES-256-GCM. The data key is wrapped with your password (PBKDF2-SHA256, 600 000 rounds); changing the password re-wraps it.
- The app locks after 15 idle minutes (configurable); a connected console stays open while locked.
- Excel exports contain passwords in plain text on purpose (they are the backup), so keep them safe.

Found a vulnerability? Please report it privately; see [SECURITY.md](SECURITY.md).

## Development

```bash
pnpm install
pnpm dev            # web app at http://localhost:1430
pnpm tauri dev      # desktop app (needs Rust and the Tauri 2 prerequisites)
pnpm test           # unit tests (Vitest)
pnpm typecheck
```

| Path | What |
|---|---|
| `src/core` | Data model, validation, Excel, history, encryption, switch CLI session, config parsing / comparison / generation (shared by web and desktop) |
| `src/platform` | Storage and connections per platform |
| `src/ui` | React screens and components |
| `src-tauri` | Desktop app in Rust: SQLite, serial, SSH (russh), Telnet, updater |

Built with React, TypeScript, Vite, ExcelJS, xterm.js and Tauri 2. See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and checks.

### Releasing

```bash
scripts/release.sh 1.2.0
```

The script bumps the version, runs the tests, then commits, tags and pushes. The tag starts the **Release (desktop)** workflow, which builds for the platforms in the repository variable `RELEASE_PLATFORMS` (default `macos,windows,linux`; `linux-arm` is also available) and publishes the release with signed update packages. Every push to `main` deploys the web app to GitHub Pages.

Desktop updates are signed with the key in the repository secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; installed apps accept only packages that match the public key in `src-tauri/tauri.conf.json`. Keep a copy of the private key and its password somewhere safe: without them, no update can be published that existing installations accept.

## Contributing

Issues and pull requests are welcome; please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) first.

## License

[MIT](LICENSE) © 2026 Harendra Chauhan

Cisco and Catalyst are trademarks of Cisco Systems, Inc. This project is not affiliated with or endorsed by Cisco.
