import { EntitySanctionsTriageEngine } from "./triage.js";
import { normalizeEntityName } from "./normalizer.js";
import type { ScreeningAlert, TriageDisposition } from "./types.js";

interface BenchmarkCase {
  alert: ScreeningAlert;
  expected: TriageDisposition;
}

function build16Cases(): BenchmarkCase[] {
  const c = (
    alertId: string,
    entityKey: string,
    subjectName: string,
    candidateName: string,
    expected: TriageDisposition,
    opts?: { dobA?: number; dobB?: number; cA?: string; cB?: string; aliases?: string[]; jur?: string; dayOffset?: number },
  ): BenchmarkCase => {
    const dt = new Date(Date.UTC(2026, 11, 1 + (opts?.dayOffset ?? 0))).toISOString();
    return {
      expected,
      alert: {
        alertId,
        entityKey,
        subjectName,
        dobYear: opts?.dobA,
        country: opts?.cA,
        jurisdiction: opts?.jur ?? "uk",
        vendorSource: "list-a",
        evaluatedAtIso: dt,
        candidate: {
          watchlistId: `wl-${entityKey}`,
          canonicalName: candidateName,
          aliases: opts?.aliases,
          dobYear: opts?.dobB,
          country: opts?.cB,
          listType: "SANCTIONS",
          revisionHash: "rev-2026-12",
        },
      },
    };
  };

  return [
    c("a01", "ent-01", "V. A. Petroff", "Viktor A. Petrov", "ESCALATE_SANCTIONS", { dobA: 1971, dobB: 1971, cA: "RU", cB: "RU" }),
    c("a02", "ent-02", "Aleksandr Kouznetsov", "Alexander Kuznetsov", "ESCALATE_SANCTIONS", { cA: "RU", cB: "RU" }),
    c("a03", "ent-03", "Mikhail Volkov", "Michael Volkoff", "ESCALATE_SANCTIONS", { dobA: 1969, dobB: 1969 }),
    c("a04", "ent-04", "Viktor Sokolov", "Viktor Sokolov", "PASS_FALSE_POSITIVE", { dobA: 1955, dobB: 1991, cA: "GB", cB: "RU" }),
    c("a05", "ent-05", "John Smith", "Johnathon Smith", "PASS_FALSE_POSITIVE", { dobA: 1988, dobB: 1952, cA: "GB", cB: "IR" }),
    c("a06", "ent-06", "Ali Al-Mansoor", "Ali Al Mansour", "ESCALATE_SANCTIONS", { aliases: ["Ali Al-Mansoor"], dobA: 1974, dobB: 1974 }),
    c("a07", "ent-07", "Elena Ivanova", "Elena Ivanova", "PASS_FALSE_POSITIVE", { dobA: 1982, dobB: 1960, cA: "DE", cB: "BY", jur: "us" }),
    c("a08", "ent-08", "Maria Garcia", "Maria Garcia Lopez", "HOLD_REVIEW"),
    c("a09", "ent-09", "Ivan Morozov", "Ivan Morozov", "PASS_FALSE_POSITIVE", { dobA: 1978, dobB: 1995, cA: "GB", cB: "RU" }),
    c("a10", "ent-09", "Ivan Morozov", "Ivan Morozov", "PASS_FALSE_POSITIVE", { dobA: 1978, dobB: 1995, cA: "GB", cB: "RU", dayOffset: 5 }),
    c("a11", "ent-10", "Sergey Smirnov", "Sergei Smirnoff", "ESCALATE_SANCTIONS", { cA: "RU", cB: "RU", jur: "us" }),
    c("a12", "ent-11", "David Miller", "David Millard", "PASS_FALSE_POSITIVE", { cA: "GB", cB: "KP" }),
    c("a13", "ent-12", "Yury Petrovich Orlov", "Yuri P. Orlov", "ESCALATE_SANCTIONS", { dobA: 1964, dobB: 1964 }),
    c("a14", "ent-13", "Robert Taylor", "Bob Tailor", "PASS_FALSE_POSITIVE", { cA: "GB", cB: "SY" }),
    c("a15", "ent-14", "Omar Haddad", "Omar Hamdan", "HOLD_REVIEW"),
    c("a16", "ent-15", "Carlos Mendoza", "Carlos Mendozza", "PASS_FALSE_POSITIVE", { dobA: 1985, dobB: 1961, cA: "ES", cB: "VE" }),
  ];
}

function naiveTokenMatchBaseline(alert: ScreeningAlert): TriageDisposition {
  const s = normalizeEntityName(alert.subjectName).split(" ")[0] ?? "";
  const w = normalizeEntityName(alert.candidate.canonicalName).split(" ")[0] ?? "";
  return s === w ? "ESCALATE_SANCTIONS" : "PASS_FALSE_POSITIVE";
}

export async function runTriageBenchmark() {
  const cases = build16Cases();
  const baselinePassed = cases.filter((c) => naiveTokenMatchBaseline(c.alert) === c.expected).length;
  const engine = new EntitySanctionsTriageEngine();
  const summary = await engine.triageBatch(cases.map((c) => c.alert));
  const enginePassed = summary.decisions.filter((d, i) => d.disposition === cases[i].expected).length;
  return {
    totalCases: cases.length,
    baselinePassed,
    baselineAccuracy: Number((baselinePassed / cases.length).toFixed(4)),
    enginePassed,
    engineAccuracy: Number((enginePassed / cases.length).toFixed(4)),
    contextCarryovers: summary.contextCarryovers,
    elapsedMs: summary.elapsedMs,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const res = await runTriageBenchmark();
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.enginePassed === res.totalCases ? 0 : 1);
}
