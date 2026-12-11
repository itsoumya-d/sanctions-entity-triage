export type TriageDisposition = "ESCALATE_SANCTIONS" | "HOLD_REVIEW" | "PASS_FALSE_POSITIVE";

export interface WatchlistEntity {
  watchlistId: string;
  canonicalName: string;
  aliases?: string[];
  dobYear?: number;
  country?: string;
  listType: "SANCTIONS" | "PEP" | "ADVERSE_MEDIA";
  revisionHash: string;
}

export interface ScreeningAlert {
  alertId: string;
  entityKey: string;
  subjectName: string;
  dobYear?: number;
  country?: string;
  jurisdiction: string;
  vendorSource: string;
  evaluatedAtIso: string;
  candidate: WatchlistEntity;
}

export interface JurisdictionalRule {
  id: string;
  description: string;
  escalate_similarity_floor?: number;
  review_similarity_floor?: number;
  decision_memory_ttl_days?: number;
  dob_mismatch_suppression_gap_years?: number;
  source_url: string;
}

export interface JurisdictionPack {
  jurisdiction: string;
  regime: string;
  checked_on: string;
  rules: JurisdictionalRule[];
}

export interface PriorResolutionDocument {
  entityKey: string;
  watchlistId: string;
  revisionHash: string;
  disposition: TriageDisposition;
  decidedAtIso: string;
}

export interface EntityMemoryStore {
  findOne(filter: { entityKey: string; watchlistId: string }): Promise<PriorResolutionDocument | null>;
  upsert(filter: { entityKey: string; watchlistId: string }, doc: PriorResolutionDocument): Promise<void>;
}

export interface TriageDecision {
  alertId: string;
  entityKey: string;
  disposition: TriageDisposition;
  similarityScore: number;
  contextCarriedForward: boolean;
  reasons: string[];
  ruleApplied: string;
}

export interface TriageBatchSummary {
  rowsIn: number;
  rowsOut: number;
  rowsEscalated: number;
  rowsHeld: number;
  rowsSuppressed: number;
  contextCarryovers: number;
  elapsedMs: number;
  decisions: TriageDecision[];
  auditDigest: string;
}
