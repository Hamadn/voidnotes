# Handling note files that are not valid UTF-8: primary-source findings

- **Date:** 2026-12-11
- **Question:** For a file-native desktop markdown notes app (Electron/TypeScript, files owned by the user in a folder, UTF-8 ecosystem: git/Obsidian/other editors), what is best practice for handling note files whose bytes are not valid UTF-8 (Windows-1252/Latin-1 legacy files, UTF-16 files, binary garbage renamed `.md`)?
- **Candidate strategies:** A) fatal strict UTF-8 decode (hide + banner); B) lossy UTF-8 decode with U+FFFD; C) transcode fallback (fatal UTF-8, then windows-1252 with UTF-16 BOM sniffing and a plausibility guard; saves write UTF-8); D) lossy decode + read-only until user converts.
- **Method:** Primary sources only (specs, official docs, upstream source at a pinned version). Secondary summaries were not used. Local experiments are labelled as such.
- **Location note:** This repo has no `docs/` convention or research-notes folder (top level holds `README.md`, `CHANGELOG.md`, `setup.md`, `MONETIZATION.md`); this file is therefore placed at `docs/non-utf8-note-encoding.md`.

## Bottom line

**The primary-source record supports option C — constrained — for this app:** fatal UTF‑8 first; if that fails, deterministic UTF‑16 decoding only when a BOM is present; otherwise a windows‑1252 fallback gated by a binary/plausibility check; notes decoded this way are visibly marked as transcoded, and saves write UTF‑8. Option A remains the fallback when the guard rejects a file or the windows‑1252 decoder is unavailable. Options B and D (as stated, i.e. starting from a *lossy* UTF‑8 decode) are not supported: they destroy the very characters a user would need to verify or perform a conversion. No primary source names a winner among A–D for a notes app specifically; this recommendation is a synthesis from the sources below, and the inference steps are marked as such in §7.

## 1. What voidnotes does today (verified in this repo)

- `src/main/notes.ts:303-308`: `new TextDecoder('utf-8', { fatal: true })`; `decodeNote` throws on invalid UTF‑8. Comment states BOM is consumed.
- Scan paths (`scanFull`, `scanDirectory`, `scanVault` in the same file, and `metaFor` at `src/main/vault.ts:973`) catch that throw, log, and skip the note; the renderer shows “N notes could not be read and are hidden” (`src/renderer/src/Viewer.tsx:191-195`).
- Saves are unconditionally UTF‑8: e.g. `src/main/vault.ts:345,376` use `atomicWrite(..., 'utf8')`; `src/main/fs.ts:83-87` passes the encoding through to `writeFile`.
- There is no encoding/read-only state anywhere user-facing: `NoteMeta` (`src/shared/types.ts:65-89`) has no encoding or transcoded field, and the renderer contains no occurrence of “encoding”.
- **Scope gap (load-bearing):** `decodeNote` is *not* the only note-reading entry point. `VaultStore.read` (`src/main/vault.ts:294-296`) and many write/mutation paths (`vault.ts:332, 419, 459, 497, 523, 541, 565, 663, 831`) use Node `readFile(abs, 'utf8')`, and `src/main/search-index.ts:28` likewise. Node documents that decoding invalid UTF‑8 from a `Buffer` replaces errors with U+FFFD ([Node Buffer docs](https://nodejs.org/api/buffer.html), “character encodings” list). So “file bytes are never modified” currently holds for the scan/list flow, but not by construction for every API path: e.g. `notes:read` (`src/main/ipc.ts:219`) returns lossy text for any parsed path, and `writeUnlocked` (`vault.ts:332-345`) re-reads lossily, parses frontmatter, then writes UTF‑8. Any adoption of A/C/D must route *all* note byte entry points through the same decoder, or the chosen policy only applies to listing.
- No test in `tests/` references `decodeNote` or invalid UTF‑8 (grep, 2026-12-11).

## 2. WHATWG Encoding Standard (Living Standard, last updated 2026-12-10; accessed 2026-12-11)

Source: https://encoding.spec.whatwg.org/

- **Fatal vs replacement semantics.** `TextDecoderOptions.fatal=true` sets the decoder’s error mode to `"fatal"` (§7.2 constructor; §7.1 defines the default error mode as `"replacement"`). In `"fatal"` mode `decode()` throws a `TypeError` when the decoder returns an error (§7.2 `decode()` steps). In `"replacement"` mode the error path pushes U+FFFD (§4.1 “process an item”).
- **UTF‑8 is the only sanctioned encoding for new/existing formats in new contexts.** §4.2: “Authors must use the UTF-8 encoding… New protocols and formats, as well as existing formats deployed in new contexts, must use the UTF-8 encoding exclusively.” §6 provides the hooks other standards should use: UTF‑8 decode (which strips an `EF BB BF` BOM and uses replacement mode) for decoding, and “UTF-8 decode without BOM or fail” (fatal mode, returns failure) where failure is wanted. The spec thus sanctions both outcomes; the caller chooses.
- **BOM handling is not part of `TextDecoder` encoding switching.** Per §4, BOM handling sits in wrapper algorithms, not in the encodings themselves. In the `TextDecoder` API (§7.1 “serialize I/O queue”), if the decoder’s encoding is UTF‑8 or UTF‑16BE/LE and `ignoreBOM` is false (the default), a leading U+FEFF is dropped. A `TextDecoder('utf-8')` will *not* switch to UTF‑16 when it sees `FF FE`; it will error/replace. BOM-based encoding *selection* is the separate legacy “BOM sniff” hook (§6.1): `EF BB BF`→UTF‑8, `FE FF`→UTF‑16BE, `FF FE`→UTF‑16LE, and the accompanying `decode` algorithm notes “the byte order mark is more authoritative than anything else.” §6.1 also warns that standards are “strongly discouraged from using decode, BOM sniff, and encode, except as needed for compatibility” — i.e. BOM sniffing is a compatibility measure, which is exactly this use case.
- **Labels.** §4.2 table: the label `"utf-16"` (like `"unicode"`, `"ucs-2"`) maps to UTF‑16LE, so explicit `"utf-16le"`/`"utf-16be"` labels are preferable to `"utf-16"`. The windows‑1252 row lists many labels, and the note after the table states that `"latin1"`, `"iso-8859-1"` and `"ascii"` are *labelled* windows‑1252 in this standard — e.g. byte `0x80` decodes as U+20AC (€) under all of them. It warns that non-conforming software may map the historically undefined ranges differently. Practical consequence: a “Latin‑1” fallback implemented with WHATWG windows‑1252 differs from strict ISO‑8859‑1 only in bytes `0x80–0x9F` (C1 range); bytes `≥0xA0` agree.
- **windows‑1252 decoding never fails.** §9.1 single‑byte decoder returns “error” only when the byte’s index pointer is null. The windows‑1252 index (`index-windows-1252.txt`, identifier `e56d49d9…`, dated 2024‑09‑18) assigns all 128 high pointers (0–127), including the C1 controls (`0x81`→U+0081, `0x8D`→U+008D, `0x8F`→U+008F, `0x90`→U+0090, `0x9D`→U+009D). Therefore `TextDecoder('windows-1252')` — fatal or not — “succeeds” on arbitrary bytes. A corollary (derived): round‑trip losslessness cannot distinguish windows‑1252 text from binary garbage or from another single‑byte encoding; plausibility must come from an app-level guard, which the spec does not provide.
- **Security framing.** §2 (Security background) attributes real attacks to producer/consumer encoding disagreement and concludes the problems “go away when exclusively using UTF-8.”

Local verification (system Node v26.15.0, 2026-12-11, not the Electron runtime): fatal UTF‑8 throws on `FF FE 61 00`; UTF‑8 decoder strips `EF BB BF`; fatal UTF‑16LE throws on an odd trailing byte and on a lone surrogate and decodes a valid pair; fatal windows‑1252 still decodes `0x81` to U+0081.

## 3. Unicode Standard guidance on U+FFFD substitution

Source: *The Unicode Standard, Version 15.1.0*, Chapter 3, §3.9 “Unicode Encoding Forms”, pp. 124–129 (https://www.unicode.org/versions/Unicode15.1.0/ch03.pdf).

- Well-formed UTF‑8 is defined by Table 3‑7; byte values `C0–C1` and `F5–FF` are disallowed outright.
- Definition D93 (Encoding form conversion): “A conformant encoding form conversion will treat any ill-formed code unit sequence as an error condition” (conformance clause C10). Stopping/signalling error is the conformant baseline.
- §3.9 further states that *silently ignoring* ill-formed sequences is “strongly discouraged because joining text from before and after the ill-formed sequence can cause the resulting text to take a new meaning,” especially in formats carrying embedded code.
- “U+FFFD Substitution of Maximal Subparts” (D93a/D93b): an increasing number of implementations replace each maximal subpart of an ill-formed subsequence with a *single* U+FFFD and resume after it — but “the Unicode Standard does not require this practice for conformance.” Tables 3‑8 to 3‑11 show that for most ill-formed classes (non-shortest forms, surrogate encodings, beyond-range, stray continuation bytes) *every byte* becomes its own U+FFFD; only truncated-otherwise-valid sequences collapse multiple bytes into one U+FFFD.
- Relevance to option B’s claim: maximal-subpart substitution is well-defined and consistent (and WHATWG’s replacement mode implements the same idea), but it is information-destroying by construction: many distinct ill-formed byte sequences map to the same U+FFFD-containing string, so the original bytes/characters cannot be recovered from the decoded string. Any later save of that string in UTF‑8 bakes the loss into the file.

## 4. VS Code’s actual behaviour (docs + source, tag 1.150.0)

Docs: https://code.visualstudio.com/docs/editing/codebasics ("File encoding support"): encoding is set via `files.encoding`, shown in the status bar, and clicking it lets the user “reopen or save the active file with a different encoding.”

Source (microsoft/vscode @ `1.150.0`):

- **Defaults:** `files.encoding` default is `'utf8'` (“default character set encoding to use when reading and writing files”); `files.autoGuessEncoding` default is **`false`**; `files.candidateGuessEncodings` default `[]`. (`src/vs/workbench/contrib/files/browser/files.contribution.ts:212-237`.)
- **Detection order** (`src/vs/workbench/services/textfile/common/encoding.ts`): `detectEncodingByBOMFromBuffer` (line 280) checks UTF‑16BE/LE BOMs then UTF‑8 BOM. `detectEncodingFromBuffer` (line 490) then applies a zero-byte heuristic over the first 512 bytes to recognise BOM-less UTF‑16LE/BE and to flag `seemsBinary` (its comment admits false positives and negatives). Statistical guessing via `jschardet` runs only if `autoGuessEncoding` is on, the file doesn’t seem binary, and no encoding was detected (line 546); it is capped at 64 KiB (`AUTO_ENCODING_GUESS_MAX_BYTES = 512*128`, line 30), ignores `ascii`/`utf-16`/`utf-32` guesses (line 317), and in 1.150 additionally verifies candidate encodings by lossless re-decode before accepting one (lines 351-364 ff). `windows1252` is in `SUPPORTED_ENCODINGS` with guessable name `windows-1252` (lines 587 ff).
- **Fallback decode is lossy UTF‑8.** In `DecoderStream.create`, the UTF‑8 branch constructs `new TextDecoder()` with no `fatal` option (line 88) — i.e. replacement mode; non‑UTF‑8 encodings go through iconv‑lite.
- **Binary guard:** `toDecodeStream` throws `STREAM_IS_BINARY` when `seemsBinary && acceptTextOnly` (line 143), and the editor model passes `acceptTextOnly: !allowBinary` on first resolve (`textFileEditorModel.ts:548`).
- **Save-back preserves the opened encoding.** The model stores `contentEncoding` with the comment “Keep the original encoding to not loose it when saving” (`textFileEditorModel.ts:623-629`) and uses it as the preferred write encoding (`textFileService.ts:825-834`, `getPreferredWriteEncoding`/`getPreferredReadEncoding`: explicit option > detected > configured `files.encoding`).

So VS Code’s *default* path for a BOM-less windows‑1252 file is effectively option B (lossy UTF‑8, saved back as UTF‑8 with U+FFFDs) **unless** the user opts into `autoGuessEncoding` or uses the status-bar “Reopen with Encoding” escape hatch. VS Code can lean on that hatch; voidnotes has no encoding UI at all (verified in §1), so copying VS Code’s default would import the data-loss path without its mitigation.

## 5. Node.js `TextDecoder` availability

Source: Node.js docs, Util (`https://nodejs.org/api/util.html`) and Internationalization (`https://nodejs.org/api/intl.html`); also checked the v22 docs (this repo’s `package.json` requires Node ≥22 for tooling).

- With **full‑ICU** — “the default behavior if no `--with-intl` flag is passed. The official binaries are also built in this mode” (intl.html) — `TextDecoder` supports the full WHATWG table, including `'windows-1252'` (with aliases `latin1`, `iso-8859-1`, `ascii`, `us-ascii`, …) and `utf-16be`/`utf-16le`.
- With **`small-icu`**, only `utf-8`, `utf-16le`, `utf-16be` are supported; with **ICU disabled**, only `utf-8` and `utf-16le`, and the docs note `fatal` is “not supported when ICU is disabled.” The one WHATWG encoding Node does not support at all is `iso-8859-16`.
- `textDecoder.decode` throws `TypeError` on decoding errors when `fatal` is true; constructing a decoder with an unsupported label throws `RangeError` (WHATWG §7.2).
- Caveat: these tables describe Node builds, not Electron’s bundled runtime (this repo pins Electron `^45.5.0`, `package.json:61`). Whether the shipped Electron main process accepts `'windows-1252'` was **not** verified here; see §7.

## 6. Git, Obsidian, CommonMark

- **Git** (`gitattributes(5)`, “working-tree-encoding”, https://git-scm.com/docs/gitattributes): Git “recognizes files encoded in ASCII or one of its supersets (e.g. UTF-8, ISO-8859-1…) as text files. Files encoded in certain other encodings (e.g. UTF-16) are interpreted as binary,” so built-in tools won’t display them. With the attribute set, Git re-encodes working-tree→UTF‑8 on add (stored in the index) and back on checkout, warns about round-trip pitfalls, and advises: “Use the working-tree-encoding attribute only if you cannot store a file in UTF-8 encoding.” Git’s canonical stored form is UTF‑8; a windows‑1252 `.md` is preserved byte-for-byte in the repo (and displayed as text), while a UTF‑16 `.md` needs explicit declaration to be treated as text at all. (`git-config(1)`: `i18n.commitEncoding` defaults to `utf-8`, but that governs commit messages only.)
- **Obsidian:** the official help source (github.com/obsidianmd/obsidian-help, commit `dfcde45808a9`, 2026-11-29) promises plain-text `.md` files in a vault folder that “other text editors” can edit, with automatic refresh on external changes (`en/Files and folders/How Obsidian stores data.md:10-12`). A search of `en/**/*.md` for `utf-8|utf8|encoding` found **no statement about file encoding** — the only hits concern URI percent-encoding. Obsidian’s actual decode/save behaviour for non‑UTF‑8 files is therefore **unproven from primary sources** here; the “plain text, use other editors” promise is only well-defined if vault files are UTF‑8.
- **CommonMark 0.31.2** (§1, https://spec.commonmark.org/0.31.2/): “This spec does not specify an encoding; it thinks of lines as composed of characters… A conforming parser may be limited to a certain encoding.” The Markdown format itself imposes no byte-level fallback. (§2.3 additionally mandates replacing U+0000 with U+FFFD in parsing, for security — a late-stage sanitisation, not a file-decoding policy.)

## 7. Harm each option prevents/causes (one plain sentence each)

- **A (fatal strict, hide + banner):** it prevents any silent mangling or overwrite of the user’s bytes, at the cost of making a recoverable legacy note completely invisible and uneditable in the app until the user fixes the file with an external tool.
- **B (lossy UTF‑8):** it prevents lock-out and crashes, at the cost of irreversibly replacing every ill-formed sequence with U+FFFD on the next save — for a windows‑1252 `é` (single byte `0xE9`) that is one irrecoverable `�` where a letter used to be.
- **C (guarded transcode fallback, save as UTF‑8):** it prevents both lock-out and U+FFFD loss for genuine windows‑1252/UTF‑16-BOM files, at the cost of risking a silent, wrong transcoding (saved permanently as UTF‑8) when the file is actually in some other legacy encoding or is binary garbage that passes the guard.
- **D (lossy decode + read-only until convert):** it prevents accidental overwrite while keeping the note visible, at the cost of showing the user already-mangled text (`�` instead of the real characters), so any conversion performed from that view bakes the loss in — unless the “convert” step re-decodes the original bytes, at which point D is really C with a gate.

## 8. Recommendation for this app: C, constrained (A as fallback)

Why the record points to C here, given this app’s context (user-owned plain `.md` files, no encoding UI, UTF‑8 ecosystem):

1. **The two deterministic cases are spec-backed, not guesses.** UTF‑16 with a BOM is resolved by an explicit byte table (WHATWG §6.1 BOM sniff), and fatal UTF‑16 decoding rejects odd-length/lone-surrogate input (WHATWG §14.2 shared decoder; locally verified in Node). windows‑1252 is the WHATWG-canonical decoding for the `latin1`/`iso-8859-1`/`ascii` labels (§4.2), which covers the stated legacy case (Windows-1252/Latin‑1) exactly.
2. **UTF‑8-on-save matches every ecosystem signal available.** WHATWG §4.2 (UTF‑8 exclusively for formats in new contexts), §6 hooks (UTF‑8 decode/encode are the ones other standards should use), Git storing UTF‑8 in the index and advising UTF‑8 storage, and this app’s existing unconditional UTF‑8 writes (`vault.ts` above). Preserving windows‑1252/UTF‑16 on save would perpetuate files that Git treats as opaque/binary and that default-configured editors mangle.
3. **A alone fails the app’s core promise for the common legacy case.** A Windows-edited `.md` in windows‑1252 or UTF‑16 is ordinary user data in the user’s own folder; hiding it behind “fix the file” with no in-app recovery requires an external tool the notes-app user may not have. (Product judgement — see §9.)
4. **B is the worst option *in this app specifically*.** VS Code’s default is B-like, but VS Code pairs it with a visible encoding indicator, “Reopen/Save with Encoding,” and save-back preservation. Voidnotes has none of those; B here would be silent character destruction.
5. **D as stated inherits B’s destruction.** Its protective effect (no overwrite) can be obtained inside C by the guard + A-fallback + a visible “transcoded” notice (§10), without displaying mangled text. A C-read + D-gate hybrid (read-only until an explicit “Convert to UTF‑8”) is a defensible stricter variant, but it is not what D describes (D starts from lossy decode), and no primary source addresses the UX choice; treat it as an inference-level option, costed in §9.

Constraints that keep C honest (each is a direct consequence of §2):

- Fatal UTF‑8 must be tried **first**; only its failure may trigger fallback (a valid UTF‑8 file must never be re-interpreted).
- UTF‑16 decoding only on an actual BOM (`FE FF` / `FF FE`), with a fatal UTF‑16 decoder; no BOM-less UTF‑16 guessing (VS Code’s zero-byte heuristic admits false positives/negatives in its own comment).
- windows‑1252 fallback only for BOM-less, fatal-UTF‑8-failing input, and only if a plausibility guard passes; guard failure → A (hide + banner). The guard must exist because windows‑1252 decoding itself never fails (§2).
- Fallback notes must be marked (internally and in the UI) as transcoded-from-<encoding>; scanning/searching/viewing must never write the file; only a user-initiated save writes, and it writes UTF‑8.
- If `new TextDecoder('windows-1252')` throws (small-icu/no-ICU build, §5), degrade to A for those files instead of crashing.
- The same decoder must be applied at **all** note-read entry points (§1 scope gap), and writes to guard-rejected files must be refused at the vault layer, not merely hidden in the list UI.

## 9. What is unproven / inference (explicit)

- **No primary source selects among A–D for a markdown notes app.** The recommendation in §8 is a synthesis; the weighting of “lock-out harm” vs “wrong-transcode harm” is a product judgement, not a spec result.
- **Guard thresholds are unproven.** No source gives a validated rule/threshold for “plausible windows‑1252 text vs binary garbage.” VS Code’s 512-byte zero-byte heuristic is observed behaviour with admitted false positives/negatives, not a validated notes-app threshold. Any concrete rule (e.g. reject on NUL bytes, reject above some share of C0/C1 controls other than tab/LF/CR) is inference and needs fixtures/tests. Note the guard still cannot detect a *wrong single-byte encoding* (e.g. KOI8‑R or Shift_JIS bytes decoded as windows‑1252 will usually look like printable text) — that residual risk is inherent to option C and is only mitigated by the visible transcode notice.
- **Legacy-encoding prevalence in user vaults is unknown** here; the claim that windows‑1252/UTF‑16-BOM are the cases that matter rests on the question’s stated premise (Windows legacy files), not on measured vault data.
- **Electron runtime availability of windows‑1252 is unverified** (verified: Node v26.15.0 locally; Node full‑ICU tables in docs). The runtime-construction probe in §8 is required precisely because of this gap.
- **Obsidian’s behaviour with non‑UTF‑8 `.md` files is unproven** (§6 negative search result). “Save as UTF‑8 for Obsidian compatibility” is an inference from Obsidian’s plain-text/interop documentation plus WHATWG/Git, not an Obsidian-stated fact.
- **Whether a first-save confirmation (D-style gate on C) is worth its complexity** — flag propagation through every mutation path in `vault.ts`, plus new UI — is a product decision the sources do not settle.

## 10. Deliberate divergences from VS Code

1. **Save-back encoding (main divergence).** VS Code preserves the detected/opened encoding on save (`contentEncoding`, §4). Voidnotes should deliberately **not** copy this: it should save transcoded notes as UTF‑8. Reasons: (a) WHATWG §4.2/§6 and Git (§6) both treat UTF‑8 as the canonical stored form; (b) voidnotes has no encoding indicator/picker/settings, so preserving an invisible windows‑1252/UTF‑16 encoding would strand the file in a state other tools handle badly, with no UI to change it; (c) every existing write path already writes UTF‑8 and already canonicalises the file (injected `id`, `updated` bump, normalised frontmatter — `vault.ts:332-345`), so encoding normalisation on an explicit save is consistent with the app’s established contract. Mitigation for the surprise: the transcoded notice, and never transcoding on view/scan/index — only on save.
2. **Default guessing.** VS Code defaults `autoGuessEncoding` to **false** and falls back to lossy UTF‑8 (§4). Voidnotes diverges by making the single deterministic windows‑1252 candidate a default (gated), because it has no “reopen with encoding” hatch — but it deliberately does **not** copy VS Code’s statistical guessing (`jschardet`): a statistical pick among many legacy encodings, with no picker to correct it, maximises silent-wrong-transcode risk; the fatal-first + BOM + one-candidate design keeps every fallback case deterministic except the guard.
3. **Binary handling converges, incidentally.** Both designs end with “binary-looking input is not parsed as a note” (VS Code: `STREAM_IS_BINARY`; here: guard failure → A’s hide+banner). The mechanisms differ; the sources do not validate either threshold (§9).

## 11. Implications if C is adopted (no code changed by this report)

- `decodeNote` must return/attach provenance (e.g. `utf8 | utf-16le | utf-16be | windows-1252-transcoded`), because scan, search-index, read, and every mutation path in `vault.ts` currently re-read bytes independently (§1). A return-type-only change at `decodeNote` is insufficient.
- `NoteMeta` needs the transcoded marker if the UI notice and save policy are to be surfaced; `etagOf` remains over the *decoded string* as today, which for a transcoded note will change on first save — callers (HTTP `If-Match` in `server.ts`, `bodyHashOf` guards) must be checked against that.
- Tests: no existing invalid-UTF‑8 coverage (§1); fixtures needed for at least: windows‑1252 curly quotes/`0x80`, Latin‑1 accents, UTF‑16LE/BE with BOM, UTF‑16 fatal failures (odd byte, lone surrogate), binary garbage with NULs (guard → hidden), and a valid UTF‑8 file with a single truncated sequence (must not silently become windows‑1252 mojibake without the notice).

## Sources

1. WHATWG Encoding Standard (Living Standard, updated 2026-12-10) — https://encoding.spec.whatwg.org/ (§§2, 4, 4.1, 4.2, 6, 6.1, 7.1, 7.2, 9.1, 14.2; `index-windows-1252.txt`).
2. The Unicode Standard 15.1.0, Ch. 3 §3.9, pp.124–129 — https://www.unicode.org/versions/Unicode15.1.0/ch03.pdf
3. VS Code docs, “Basic editing / File encoding support” — https://code.visualstudio.com/docs/editing/codebasics
4. VS Code source @ tag `1.150.0`: `src/vs/workbench/services/textfile/common/encoding.ts`; `src/vs/workbench/services/textfile/common/textFileEditorModel.ts`; `src/vs/workbench/services/textfile/browser/textFileService.ts`; `src/vs/workbench/contrib/files/browser/files.contribution.ts` — https://github.com/microsoft/vscode/tree/1.150.0
5. Node.js documentation — Util/TextDecoder: https://nodejs.org/api/util.html ; Buffer encodings: https://nodejs.org/api/buffer.html ; Internationalization/full-ICU: https://nodejs.org/api/intl.html (v22 docs spot-checked for `windows-1252`).
6. Git documentation — `gitattributes(5)` “working-tree-encoding”: https://git-scm.com/docs/gitattributes ; `git-config(1)` `i18n.commitEncoding`: https://git-scm.com/docs/git-config
7. Obsidian Help source @ commit `dfcde45808a9` (2026-11-29): `en/Files and folders/How Obsidian stores data.md`, `en/Getting started/Import notes.md` — https://github.com/obsidianmd/obsidian-help (negative encoding search over `en/**/*.md` performed 2026-12-11).
8. CommonMark Spec 0.31.2, §§1, 2.3 — https://spec.commonmark.org/0.31.2/
9. This repo @ working tree 2026-12-11: `src/main/notes.ts`, `src/main/vault.ts`, `src/main/fs.ts`, `src/main/search-index.ts`, `src/main/ipc.ts`, `src/main/server.ts`, `src/shared/types.ts`, `src/renderer/src/Viewer.tsx`, `package.json`.
10. Local runtime check (labelled wherever used): system Node v26.15.0 `TextDecoder`/`Buffer` behaviour, 2026-12-11.
