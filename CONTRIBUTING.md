# Contributing to voidnotes

Thanks for your interest. voidnotes is maintained by one person in spare
time, so reviews are best-effort and there is no response-time guarantee —
but every report and pull request is read.

## Setting up

See [`setup.md`](setup.md) for prerequisites (Node.js 22+, pnpm 12),
installation, and the full development guide. In short:

```sh
pnpm install
pnpm dev          # run the app with hot reload
pnpm typecheck && pnpm lint && pnpm test
```

## Before you start

- Search existing issues first, and **open an issue before large changes**
  or new features — a short discussion beats a large rejected PR.
- Scope: voidnotes is local-first and file-native (plain Markdown in a
  folder you choose). Accounts, hosted sync, and cloud services are out of
  scope for now.

## Pull requests

- One focused change per pull request, with a
  [Conventional Commits](https://www.conventionalcommits.org/)-style subject
  (`fix(vault): …`, `feat(mcp): …`) — see `git log` for examples.
- `pnpm typecheck`, `pnpm lint`, and `pnpm test` must pass. Bug fixes need
  a regression test (see `tests/unit/` and `tests/e2e/` for patterns).
- Describe what changed and why, link the issue, and note which checks you
  ran (the PR template has a checklist).
- **AI-assisted contributions are welcome.** Tick the disclosure in the PR
  template: the human submitting the PR is accountable for understanding
  the change and verifying the tests — unexplained bulk dumps may be
  closed with a pointer here. Keep AI-assisted PRs small and reviewable.
- Update the `Unreleased` section of [`CHANGELOG.md`](CHANGELOG.md) for
  user-visible changes.

## Reporting bugs and suggesting features

Use the issue forms (bug report / feature request) — they ask for the few
details that make triage possible: voidnotes version, operating system,
a vault you can reproduce on, and steps. The app's log file location is in
Preferences → Advanced. **Never paste private note contents** into an
issue; redact vault paths and note text.

## Code of conduct and security

Participation is covered by the
[Code of Conduct](CODE_OF_CONDUCT.md). Please report conduct problems
privately (see that file), and vulnerabilities via the
[Security Policy](SECURITY.md) — never as a public issue.

## License

By contributing, you agree your contributions are licensed under the
project's [MIT License](LICENSE).
