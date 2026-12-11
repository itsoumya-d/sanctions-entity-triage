import { describe, expect, it } from "vitest";
import {
  EntitySanctionsTriageEngine,
  InMemoryDocumentMemoryStore,
  TriageConfigError,
  TriageDependencyError,
  loadJurisdictionPack,
  runTriageBenchmark,
  type EntityMemoryStore,
  type ScreeningAlert,
} from "../src/index.js";

function makeAlert(overrides?: Partial<ScreeningAlert>): ScreeningAlert {
  return {
    alertId: "alt-1",
    entityKey: "ent-1",
    subjectName: "Viktor Petrov",
    dobYear: 1971,
    country: "RU",
    jurisdiction: "uk",
    vendorSource: "sanctions-feed",
    evaluatedAtIso: "2026-12-10T10:00:00.000Z",
    candidate: {
      watchlistId: "wl-1",
      canonicalName: "Viktor A. Petroff",
      dobYear: 1971,
      country: "RU",
      listType: "SANCTIONS",
      revisionHash: "rev-1",
    },
    ...overrides,
  };
}

describe("EntitySanctionsTriageEngine", () => {
  it("1. Normal case: escalates transliterated match and suppresses contradicting common name", async () => {
    const engine = new EntitySanctionsTriageEngine();
    const res = await engine.triageBatch([
      makeAlert({ alertId: "hit-1", subjectName: "V. A. Petroff" }),
      makeAlert({
        alertId: "fp-1",
        entityKey: "ent-2",
        subjectName: "Viktor Petrov",
        dobYear: 1955,
        country: "GB",
        candidate: {
          watchlistId: "wl-2",
          canonicalName: "Viktor Petrov",
          dobYear: 1992,
          country: "RU",
          listType: "SANCTIONS",
          revisionHash: "rev-1",
        },
      }),
    ]);
    expect(res.rowsIn).toBe(2);
    expect(res.decisions[0].disposition).toBe("ESCALATE_SANCTIONS");
    expect(res.decisions[1].disposition).toBe("PASS_FALSE_POSITIVE");
  });

  it("2. Empty & missing input: rejects empty alert batch and missing jurisdiction pack", async () => {
    const engine = new EntitySanctionsTriageEngine();
    await expect(engine.triageBatch([])).rejects.toThrow(TriageConfigError);
    expect(() => loadJurisdictionPack("zz")).toThrow(TriageConfigError);
  });

  it("3. Malformed input: rejects blank names, invalid DOB years, and bad timestamps", async () => {
    const engine = new EntitySanctionsTriageEngine();
    await expect(engine.triageBatch([makeAlert({ subjectName: "   " })])).rejects.toThrow(TriageConfigError);
    await expect(engine.triageBatch([makeAlert({ dobYear: 1850 })])).rejects.toThrow(TriageConfigError);
    await expect(engine.triageBatch([makeAlert({ evaluatedAtIso: "not-a-date" })])).rejects.toThrow(TriageConfigError);
  });

  it("4. Boundary value: respects exact 5-year UK DOB contradiction gap boundary vs 4-year gap", async () => {
    const engine = new EntitySanctionsTriageEngine();
    const res = await engine.triageBatch([
      makeAlert({
        alertId: "gap-5",
        entityKey: "ent-5",
        subjectName: "Viktor Petrov",
        dobYear: 1970,
        candidate: { watchlistId: "wl-5", canonicalName: "Viktor A. Petrov", dobYear: 1975, country: "RU", listType: "SANCTIONS", revisionHash: "r1" },
      }),
      makeAlert({
        alertId: "gap-4",
        entityKey: "ent-4",
        subjectName: "Viktor Petrov",
        dobYear: 1971,
        candidate: { watchlistId: "wl-4", canonicalName: "Viktor A. Petrov", dobYear: 1975, country: "RU", listType: "SANCTIONS", revisionHash: "r1" },
      }),
    ]);
    expect(res.decisions[0].disposition).toBe("PASS_FALSE_POSITIVE");
    expect(res.decisions[1].disposition).toBe("ESCALATE_SANCTIONS");
  });

  it("5. Dependency failure: wraps failing EntityMemoryStore lookup into TriageDependencyError", async () => {
    const brokenStore: EntityMemoryStore = {
      async findOne() {
        throw new Error("MongoServerSelectionError: connection timed out");
      },
      async upsert() {},
    };
    const engine = new EntitySanctionsTriageEngine({ store: brokenStore });
    await expect(engine.triageBatch([makeAlert()])).rejects.toThrow(TriageDependencyError);
  });

  it("6. Invariant: conserves rowsIn == rowsEscalated + rowsHeld + rowsSuppressed and carries forward prior clears", async () => {
    const store = new InMemoryDocumentMemoryStore();
    const engine = new EntitySanctionsTriageEngine({ store });
    const fp = makeAlert({
      alertId: "r1",
      entityKey: "ent-mem",
      dobYear: 1955,
      evaluatedAtIso: "2026-12-01T00:00:00.000Z",
      candidate: { watchlistId: "wl-mem", canonicalName: "Viktor A. Petrov", dobYear: 1990, country: "RU", listType: "SANCTIONS", revisionHash: "rev-1" },
    });
    const first = await engine.triageBatch([fp]);
    const second = await engine.triageBatch([{ ...fp, alertId: "r2", evaluatedAtIso: "2026-12-08T00:00:00.000Z" }]);
    expect(first.rowsIn).toBe(first.rowsEscalated + first.rowsHeld + first.rowsSuppressed);
    expect(second.contextCarryovers).toBe(1);
    expect(second.decisions[0].disposition).toBe("PASS_FALSE_POSITIVE");
  });

  it("7. Benchmark: 16-case screening suite clears 16/16 vs naive token baseline", async () => {
    const bench = await runTriageBenchmark();
    expect(bench.totalCases).toBe(16);
    expect(bench.baselinePassed).toBeLessThan(bench.enginePassed);
    expect(bench.engineAccuracy).toBe(1);
  });
});
