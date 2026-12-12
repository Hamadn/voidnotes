# Making money with voidnotes

> **Superseded (2026-12-12):** voidnotes is going open source under the MIT
> license (see `LICENSE`). The paid-Pro plan below is abandoned and kept only
> as history; there will be no license gating of features.

Decisions so far: **Linux + Windows first**, stay **local for now** (no repo
remote, no store account), **polish first, sell in a few months**.

## What the market actually rewards (checked 2026-12-09)

Obsidian — the incumbent local-first, file-based notes app — publishes its
model at https://obsidian.md/pricing:

- **Core app: free without limits, no sign-up.**
- **Sync: $4/user/month billed annually** ($5 monthly) — paid *service*.
- **Publish: $8/site/month billed annually** ($10 monthly) — paid *service*.
- **Catalyst: $25 one-time** — early access + "support development".
- **Commercial: $50/user/year** — voluntary license for work use.

Lesson: in local-first notes, people pay for **services and support**, not
for unlocking basic note-taking. A subscription wall around the core editor
would fight a free, beloved incumbent and destroy trust. We copy the shape,
not the company:

## Recommended model

### Phase A — polish (now, no spend)

- [ ] Finish the audit-note checkbox conversion (bookkeeping/polish).
- [ ] Keep the core app complete and free-quality; no feature gates yet.
- [ ] Decide the Pro feature list (below) before writing any license code.

### Phase B — launch (Linux + Windows, first revenue)

- **Free core, forever**: editing, search, history, manual backups, trash —
  never crippled, no account, no telemetry.
- **Pro license, one-time (~$39 launch, then $49)**, sold through a
  merchant-of-record (Paddle or Lemon Squeezy preferred over a plain store:
  they handle global VAT/sales tax and refunds for you):
  - automation server + MCP access (today's differentiator for AI tooling),
  - scheduled/automated backups and backup encryption,
  - Git-sync assistant (multi-device via the user's own git remote),
  - batch export (PDF/HTML for a whole vault),
  - early-access builds and priority support.
- **Commercial/team license, $50/user/year, voluntary** for business use
  (Obsidian-proven; businesses also need an invoice path).
- **Licensing tech**: offline signed license token (Ed25519). The store
  issues it; the app verifies with a shipped public key. No phone-home, no
  activation server, lost-license recovery via the store account. A
  one-time license never expires; the app keeps working without it, it only
  gates Pro entry points.
- **Distribution**: create the GitHub repo then (Releases = `electron-updater`
  feed + public legitimacy). Until then, keep everything local.
- **Windows signing**: SmartScreen/reputation will hurt an unsigned `.exe`;
  budget for managed cloud signing (Azure Artifact Signing is
  pay-as-you-go — verify the current price in the Azure calculator before
  committing; identity validation takes lead time, start weeks early).
  Linux AppImage can ship unsigned with published checksums.

### Phase C — only if Phase B shows demand (months later)

- [ ] Hosted, end-to-end-encrypted **Sync at ~$4–6/user/month** (the
      proven revenue line) — this is a backend product: accounts, billing,
      status page, privacy policy. Do not build it speculatively.
- [ ] macOS (Apple Developer $99/yr + notarization) once revenue covers it.

## Positioning against the free incumbent

- **AI/agent-native**: MCP server + loopback HTTP API out of the box
  (gated as Pro automation, generous local trial).
- **Simple one-time price** vs. subscriptions; "pay once, yours forever".
- **Linux-first polish** (real desktop entry, AppImage) where many
  competitors are Mac-first.
- **Privacy you can verify**: local logs only, no telemetry, plain Markdown
  vault you can leave with at any time.

## Explicitly avoid

- Subscribing users to keep using their own local files.
- Account walls, ads, or data collection ("free" tier bait).
- Building hosted sync/accounts before anyone has paid for anything.

## Rough first-year math (sanity check, not a promise)

At $39 net of store fees (~$35 after fees), 100 Pro sales ≈ $3,500;
1,000 sales ≈ $35,000. The commercial $50/user/year line and a later Sync
subscription are where recurring income would come from — which is why
Phase B must not burn trust with aggressive gating.
