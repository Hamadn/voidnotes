---
name: verify-change-feed
description: Verify the vault change-feed invariants when touching src/main/change-feed.ts, the feed paths in src/main/vault.ts, or the /_changes route in src/main/server.ts. Use before merging any change to feed recording, retention, gap logic, or sequence lifecycle.
---

# Verify the change feed

## The property

Concurrent store operations never lose an update, and the session change
feed is gapless within its retained window — or it says so via a gap flag.
A break harms every polling HTTP/MCP client silently (missed changes,
stale reads), and order/timing bugs are what hand-written cases reach least.

## The check

Run the seeded stress suite against the real code (no mocks):

```
node tests/run.mjs --unit --filter=feed-stress
```

It drives deterministic seeded op sequences (mulberry32; seeds in the
file) through the real `ChangeFeed` and a real `VaultStore` on a temp
vault, asserting after every step/batch:

1. No lost update: final on-disk contents match a sequential model.
2. Feed integrity: retained seqs are contiguous, end at `lastSeq`, and
   `changes(since, limit)` equals the model filter/slice exactly.
3. Gap honesty: `gap(since)` matches the model rule
   `since < oldestSeq - 1 || since > lastSeq` (computed independently in
   the test — never via the code under test); a cursor ahead of this
   session (stale-session cursor) is always a gap.

A failure prints the seed; replay by running that seed's section only.
On failure, decide: real bug vs harness model error — read the smallest
failing sequence in the model before touching production code.

## Proven able to fail

Removing the `since > lastSeq` clause from `feedGap` (the pre-`0123902`
behaviour) fails all 5 checks. Reintroduce a known break on a scratch
change whenever you doubt the harness.

## Coverage record

- Covers: `src/main/change-feed.ts` (all), feed delegation points in
  `src/main/vault.ts` (`recordChange`, getters, `open()` reset), and the
  `/_changes` gap fields via `tests/unit/server.mjs`.
- Does not cover: watcher-delivered external edits (timing), cross-process
  writers, or retention under real clock/disk failures.
- Sync commit: `18a1f84` (ChangeFeed extraction). Move this forward only
  after re-running the check at a new commit and confirming it still
  describes the code. If the covered files changed since the sync commit
  without a rerun, treat this skill as stale and re-verify first.

## Bounds

Generated inputs, not a proof: three pure-feed seeds × 2000 ops and two
store seeds × 120 ops. Passing means no counterexample in those runs,
not correctness for every interleaving.
