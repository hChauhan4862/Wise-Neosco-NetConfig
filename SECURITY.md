# Security policy

Wise Neosco NetConfig stores switch credentials and talks to network equipment, so security reports matter.

## Supported versions

Only the latest release (and the web app, which always runs the latest code) gets fixes.
The desktop app updates itself from Settings → Updates.

## Reporting a vulnerability

**Please do not open a public issue, discussion or pull request for a vulnerability.**

Report it privately through GitHub:
[Security → Report a vulnerability](../../security/advisories/new).

Include what you can of:

- what an attacker can do, and what they need first (local access, a malicious Excel file, a hostile switch on the console line, …);
- steps or a proof of concept;
- the version, platform (web / macOS / Windows / Linux) and browser.

Do not include real credentials, configurations or site data.

You can expect a first answer within a week. Once a fix is released, the advisory is published
with credit to you, unless you prefer otherwise.

## Scope

In scope: the web app, the desktop app, the release and update pipeline in this repository.

Out of scope: vulnerabilities in Cisco switch firmware (report those to Cisco), and findings that
need an already compromised computer or browser profile.

## How the app protects data

- All stored records are encrypted with AES-256-GCM. The data key is wrapped with your password
  (PBKDF2-SHA256, 600 000 rounds) and never stored in clear.
- There is no password recovery and no server: data stays in the browser or on the computer.
- Desktop updates are accepted only when signed with the project's update key.
- Excel exports contain passwords in plain text by design (they are the backup): keep them safe.
