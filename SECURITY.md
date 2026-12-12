# Security Policy

## Supported versions

voidnotes is a 0.x project maintained by one person. Security fixes land in
the latest release only — please upgrade before reporting against an older
version.

| Version          | Supported |
| ---------------- | --------- |
| Latest 0.x       | ✅        |
| Older releases   | ❌        |

## Reporting a vulnerability

Please **do not open a public issue** for a vulnerability.

Use GitHub's private vulnerability reporting instead: go to the repository's
[Security tab](https://github.com/Hamadn/voidnotes/security) and choose
**Report a vulnerability**. If that button is unavailable, contact the
maintainer privately via GitHub ([@Hamadn](https://github.com/Hamadn)).

Please include:

- a description of the issue and its impact;
- the affected voidnotes version(s) and operating system;
- steps or a proof of concept to reproduce it.

## What to expect

- Acknowledgement and investigation are best-effort (solo maintainer, spare
  time — no response-time guarantee).
- Fixes are developed privately, then published as a GitHub security
  advisory together with a fixed release.
- Reporters are credited in the advisory unless they prefer to stay
  anonymous.

## Scope notes for reporters

voidnotes is local-first: your notes are plain Markdown files on your own
machine, there is no account, and error reporting to Sentry is strictly
opt-in (off by default). Reports about the local HTTP/MCP server
(loopback-only by design), IPC/preload boundary, vault path handling, and
package/theme import are all in scope.
