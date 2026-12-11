import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { InMemoryDocumentMemoryStore } from "./adapters/documentStore.js";
import { nameSimilarity } from "./normalizer.js";
import type {
  EntityMemoryStore,
  JurisdictionPack,
  ScreeningAlert,
  TriageBatchSummary,
  TriageDecision,
  TriageDisposition,
} from "./types.js";

export class TriageConfigError extends Error {}
export class TriageDependencyError extends Error {}

const DEFAULT_PACKS_DIR = path.resolve(import.meta.dirname, "..", "packs");

export function loadJurisdictionPack(jurisdiction: string, packsDir: string = DEFAULT_PACKS_DIR): JurisdictionPack {
  const code = jurisdiction.trim().toLowerCase();
  if (!code || !/^[a-z]{2,4}$/.test(code)) {
    throw new TriageConfigError(`Invalid jurisdiction code: '${jurisdiction}'`);
  }
  const filePath = path.join(packsDir, code, "rules.json");
  if (!fs.existsSync(filePath)) {
    throw new TriageConfigError(`Missing rule pack for jurisdiction '${code}' at ${filePath}`);
  }
  const raw = JSON.parse(fs.readFileSync(filePath, "utf-8")) as JurisdictionPack;
  if (!Array.isArray(raw.rules) || raw.rules.length === 0) {
    throw new TriageConfigError(`Malformed rule pack at ${filePath}: missing rules array`);
  }
  for (const r of raw.rules) {
    if (!r.id || !r.source_url) {
      throw new TriageConfigError(`Rule in ${code} must include id and source_url`);
    }
  }
  return raw;
}

function validateAlert(alert: ScreeningAlert): void {
  if (!alert.alertId?.trim() || !alert.entityKey?.trim() || !alert.subjectName?.trim()) {
    throw new TriageConfigError("alertId, entityKey, and subjectName must be non-empty strings");
  }
  if (!alert.candidate?.watchlistId?.trim() || !alert.candidate?.canonicalName?.trim()) {
    throw new TriageConfigError(`Alert '${alert.alertId}' has malformed candidate watchlist entity`);
  }
  if (alert.dobYear !== undefined && (!Number.isInteger(alert.dobYear) || alert.dobYear < 1900 || alert.dobYear > 2100)) {
    throw new TriageConfigError(`Alert '${alert.alertId}' has out-of-range dobYear: ${alert.dobYear}`);
  }
  if (Number.isNaN(Date.parse(alert.evaluatedAtIso))) {
    throw new TriageConfigError(`Alert '${alert.alertId}' has invalid evaluatedAtIso: ${alert.evaluatedAtIso}`);
  }
}

export class EntitySanctionsTriageEngine {
  private readonly store: EntityMemoryStore;
  private readonly packsDir: string;

  constructor(options?: { store?: EntityMemoryStore; packsDir?: string }) {
    this.store = options?.store ?? new InMemoryDocumentMemoryStore();
    this.packsDir = options?.packsDir ?? DEFAULT_PACKS_DIR;
  }

  private async readMemory(entityKey: string, watchlistId: string) {
    try {
      return await this.store.findOne({ entityKey, watchlistId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TriageDependencyError(`Entity memory lookup failed for ${entityKey}: ${msg}`);
    }
  }

  private async writeMemory(entityKey: string, watchlistId: string, disposition: TriageDisposition, revisionHash: string, decidedAtIso: string) {
    try {
      await this.store.upsert({ entityKey, watchlistId }, { entityKey, watchlistId, revisionHash, disposition, decidedAtIso });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TriageDependencyError(`Entity memory write failed for ${entityKey}: ${msg}`);
    }
  }

  async triageBatch(alerts: ScreeningAlert[]): Promise<TriageBatchSummary> {
    if (!Array.isArray(alerts) || alerts.length === 0) {
      throw new TriageConfigError("alerts batch must be non-empty");
    }
    const t0 = performance.now();
    const decisions: TriageDecision[] = [];
    const seenIds = new Set<string>();
    const packCache = new Map<string, JurisdictionPack>();
    let escalated = 0;
    let held = 0;
    let suppressed = 0;
    let carryovers = 0;

    for (const alert of alerts) {
      validateAlert(alert);
      if (seenIds.has(alert.alertId)) {
        throw new TriageConfigError(`Duplicate alertId in batch: '${alert.alertId}'`);
      }
      seenIds.add(alert.alertId);

      const jur = alert.jurisdiction.trim().toLowerCase();
      let pack = packCache.get(jur);
      if (!pack) {
        pack = loadJurisdictionPack(jur, this.packsDir);
        packCache.set(jur, pack);
      }

      const mainRule = pack.rules[0];
      const dobRule = pack.rules.find((r) => r.dob_mismatch_suppression_gap_years !== undefined);
      const escalateFloor = mainRule.escalate_similarity_floor ?? 0.82;
      const reviewFloor = mainRule.review_similarity_floor ?? 0.62;
      const ttlDays = mainRule.decision_memory_ttl_days ?? 90;
      const dobGapSuppress = dobRule?.dob_mismatch_suppression_gap_years ?? 5;

      const namesToCompare = [alert.candidate.canonicalName, ...(alert.candidate.aliases ?? [])];
      const similarityScore = Math.max(...namesToCompare.map((n) => nameSimilarity(alert.subjectName, n)));

      const prior = await this.readMemory(alert.entityKey, alert.candidate.watchlistId);
      if (prior && prior.revisionHash === alert.candidate.revisionHash && prior.disposition === "PASS_FALSE_POSITIVE") {
        const ageDays = (Date.parse(alert.evaluatedAtIso) - Date.parse(prior.decidedAtIso)) / 86_400_000;
        if (ageDays >= 0 && ageDays <= ttlDays) {
          suppressed++;
          carryovers++;
          decisions.push({
            alertId: alert.alertId,
            entityKey: alert.entityKey,
            disposition: "PASS_FALSE_POSITIVE",
            similarityScore,
            contextCarriedForward: true,
            reasons: [`Prior cleared disposition valid (${Math.round(ageDays)}d <= ${ttlDays}d TTL)`],
            ruleApplied: mainRule.id,
          });
          continue;
        }
      }

      const dobDiff =
        alert.dobYear !== undefined && alert.candidate.dobYear !== undefined
          ? Math.abs(alert.dobYear - alert.candidate.dobYear)
          : undefined;
      const countryAligned =
        Boolean(alert.country && alert.candidate.country) &&
        alert.country!.trim().toUpperCase() === alert.candidate.country!.trim().toUpperCase();
      const countryContradicts =
        Boolean(alert.country && alert.candidate.country) &&
        alert.country!.trim().toUpperCase() !== alert.candidate.country!.trim().toUpperCase();

      const reasons: string[] = [`similarity=${similarityScore}`];
      let disposition: TriageDisposition;
      let ruleApplied = mainRule.id;

      if (dobDiff !== undefined && dobDiff >= dobGapSuppress) {
        disposition = "PASS_FALSE_POSITIVE";
        ruleApplied = dobRule?.id ?? mainRule.id;
        reasons.push(`DOB contradiction (gap=${dobDiff}y >= ${dobGapSuppress}y)`);
      } else if (similarityScore >= escalateFloor || (similarityScore >= reviewFloor && (dobDiff === 0 || countryAligned))) {
        disposition = "ESCALATE_SANCTIONS";
        if (dobDiff === 0) reasons.push("exact DOB corroboration");
        if (countryAligned) reasons.push("jurisdiction/nationality aligned");
      } else if (similarityScore < reviewFloor || (countryContradicts && dobDiff !== 0)) {
        disposition = "PASS_FALSE_POSITIVE";
        reasons.push(countryContradicts ? "country mismatch below escalation floor" : "below review threshold");
      } else {
        disposition = "HOLD_REVIEW";
        reasons.push("ambiguous match without secondary contradiction");
      }

      if (disposition === "ESCALATE_SANCTIONS") escalated++;
      else if (disposition === "HOLD_REVIEW") held++;
      else suppressed++;

      await this.writeMemory(
        alert.entityKey,
        alert.candidate.watchlistId,
        disposition,
        alert.candidate.revisionHash,
        alert.evaluatedAtIso,
      );
      decisions.push({
        alertId: alert.alertId,
        entityKey: alert.entityKey,
        disposition,
        similarityScore,
        contextCarriedForward: false,
        reasons,
        ruleApplied,
      });
    }

    const sortedRecords = [...decisions]
      .sort((a, b) => a.alertId.localeCompare(b.alertId))
      .map((d) => ({ alertId: d.alertId, disposition: d.disposition, ruleApplied: d.ruleApplied }));
    const auditDigest = crypto.createHash("sha256").update(JSON.stringify(sortedRecords)).digest("hex");

    return {
      rowsIn: alerts.length,
      rowsOut: decisions.length,
      rowsEscalated: escalated,
      rowsHeld: held,
      rowsSuppressed: suppressed,
      contextCarryovers: carryovers,
      elapsedMs: Number((performance.now() - t0).toFixed(3)),
      decisions,
      auditDigest,
    };
  }
}
