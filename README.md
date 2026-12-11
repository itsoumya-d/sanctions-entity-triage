# Sanctions Entity Triage

Entity-centric AML, sanctions, PEP, and adverse-media alert triage engine in TypeScript (`Node.js 22`), featuring declarative regional regulatory rule packs (`packs/<jurisdiction>/rules.json`) and persistent analyst disposition carryover (`EntityMemoryStore`) to suppress common-name false positives without hiding true sanctions hits.

## Why It Exists

Screening teams routinely lose ~50% of investigator capacity to repetitive false positives caused by common names, isolated multi-vendor lists, and lost entity-resolution context across screening runs. When `"Viktor Petrov"` born in 1955 matches a sanctioned `"Viktor Petrov"` born in 1991, naive fuzzy-name matchers re-queue the alert on every batch instead of combining transliteration normalisation with secondary identifier checks and prior cleared dispositions.

## Covered Jurisdiction Rule Packs

Verified against official public registries as of `2026-12-11` (`sources.lock.json`):

| Jurisdiction | Code | Regime | Escalate Floor | DOB Suppression Gap | Primary Source |
|---|---|---|---:|---:|---|
| United Kingdom | `uk` | UK Sanctions List (FCDO / OFSI) | `0.82` | `>= 5` years | [UK Sanctions List (GOV.UK)](https://www.gov.uk/guidance/the-uk-sanctions-list) |
| United States | `us` | OFAC SDN List | `0.80` | `>= 6` years | [OFAC Sanctions List Service](https://sanctionslist.ofac.treas.gov/) |

## Benchmark: Naive Baseline vs Entity Triage

Run the deterministic 16-case evaluation suite (`src/eval.ts`):

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run eval
```

Measured output on this repository (`node dist/eval.js`, `tests/triage.test.ts`):
- **Before (naive token-prefix baseline):** `7 / 16` (`43.75%`) accuracy on transliterated hits, DOB contradictions, ambiguous names, and repeated clears.
- **After (`EntitySanctionsTriageEngine`):** `16 / 16` (`100%`) accuracy (`contextCarryovers: 1`, `elapsedMs: 9.051` ms across 16 cases; `7 / 7` Vitest tests passing).

## Stack Decisions

- **TypeScript + Node.js 22 (`0` runtime dependencies):** Strongly typed boundary validation, NFKD transliteration normalization, and deterministic SHA-256 audit digests built directly on `node:crypto` and `node:fs`.
- **Pluggable `EntityMemoryStore` (`src/adapters/documentStore.ts`):** Matches document-store (`findOne` / `upsert`) semantics locally with zero database daemon or API keys required to test or extend.
- **Vitest + `tsc` (`devDependencies`):** Fast typechecking and isolated failure-mode test coverage without external test harnesses.

## Limits

- Uses deterministic in-memory document persistence (`InMemoryDocumentMemoryStore`) rather than managing live MongoDB replica sets or Kafka consumer groups directly.
- Evaluates Latin and romanized phonetic/transliteration variants (`Petroff`/`Petrov`, `Aleksandr`/`Alexander`); non-Latin script tokenization and fuzzy phonetic ML embeddings are not covered in this initial release.
- Source URLs in `packs/<jurisdiction>/rules.json` and `sources.lock.json` define local policy metadata and do not poll remote sanctions APIs automatically during unit tests.

## License

MIT © 2026 Soumya Debnath
