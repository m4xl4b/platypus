# Security

Platypus is a local desktop app: it reads the Claude Code session files on your computer and shows them as an office.
It has no server of its own on the internet, no account and no telemetry.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub's private reporting: on the repository page open **Security → Report a vulnerability**
(<https://github.com/m4xl4b/platypus/security/advisories/new>). Only the maintainer sees the report.

Write what you found, the version (it is in `package.json` and in the options panel), your operating system, the shell
you use (Electron or Tauri) and the steps to reproduce it. A harmless proof is enough: please do not test against
other people's computers or data.

This is a one-person project. You can expect a first answer within a week, and a fix or a decision for a confirmed
problem within 30 days for high and critical severity. You will be credited in the changelog unless you prefer not to be.

## Supported versions

Only the latest release gets security fixes. Platypus has no auto-update: you update by downloading the new release
or pulling the repository.

## What Platypus trusts and what it does not

The full threat model is in [docs/security/THREAT_MODEL.md](docs/security/THREAT_MODEL.md) and the risk register,
with every finding of the 2.18 review and its status, in [docs/security/findings.md](docs/security/findings.md).
In short:

- **Trusted**: you, your user account on the computer, the Claude Code you installed, the Platypus code you run.
- **Not trusted**: everything that reaches Platypus from a repository or a session: file names, branch names, session
  titles, tool output, error messages, transcripts. A hostile repository must not be able to run commands through
  Platypus, write into the page, or steer the agent through the text Platypus adds to its context or to `CLAUDE.md`.
- **Not trusted**: web pages open in your browser, other programs and other users on the same computer. The engine
  listens only on the loopback address, checks `Host` and `Origin`, and since 2.18 answers its API only to a session
  that its own window or a process of the same user can open. Hooks reach it over a pinned local TLS connection.
- **Out of scope**: an attacker who already runs code as your user, or who can read your home folder. Platypus cannot
  protect its data from them, and neither can Claude Code.

## What is in scope

- Command or script injection through anything Platypus builds (terminal resume, focus, shortcuts, autostart, hooks).
- Script injection into the office page, or a way around its Content-Security-Policy.
- Requests from a web page or from another local user that read sessions or answer permission requests.
- Prompt injection through the text Platypus writes for the agent (feedback, lessons, the `CLAUDE.md` section).
- Secrets that end up in the store, the logs, the exports or the reports.
- The desktop shells: navigation, window opening, exposed commands, the engine child process.
- The supply chain: dependencies, the release build, the optional ONNX model download.

## Accepted risks

Some findings are accepted and not fixed; each has an owner and a review date in the register
([docs/security/findings.md](docs/security/findings.md), section "Accepted risks"). They are looked at again by
2027-05-31, and earlier if the architecture changes.

## Automatic checks

Every push runs, besides the tests: `npm audit` and `cargo audit` (they fail on high severity), a secret scan of the
history, a check for hidden Unicode characters in tracked text files, and a short fuzz run on the transcript parser
and on the engine's regular expressions. Dependabot proposes updates for npm, cargo and GitHub Actions. The security
regression tests are in `scripts/security-test.js` and run with `npm test`.
