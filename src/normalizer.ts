const TRANSLIT_MAP: Array<[RegExp, string]> = [
  [/\baleksandr\b/g, "alexander"],
  [/\balexandr\b/g, "alexander"],
  [/\bmikhail\b/g, "michael"],
  [/\bsergey\b/g, "sergei"],
  [/\byury\b/g, "yuri"],
  [/ph/g, "f"],
  [/kou/g, "ku"],
  [/zh/g, "j"],
  [/kh/g, "h"],
  [/off\b/g, "ov"],
  [/eff\b/g, "ev"],
  [/ts/g, "c"],
];

export function normalizeEntityName(raw: string): string {
  let clean = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const [pattern, replacement] of TRANSLIT_MAP) {
    clean = clean.replace(pattern, replacement);
  }
  return clean;
}

function bigrams(str: string): Map<string, number> {
  const padded = ` ${str} `;
  const map = new Map<string, number>();
  for (let i = 0; i < padded.length - 1; i++) {
    const bg = padded.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

function diceCoefficient(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const mapA = bigrams(a);
  const mapB = bigrams(b);
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const count of mapA.values()) totalA += count;
  for (const count of mapB.values()) totalB += count;
  for (const [bg, countA] of mapA.entries()) {
    overlap += Math.min(countA, mapB.get(bg) ?? 0);
  }
  return (2 * overlap) / (totalA + totalB);
}

function tokenInitialScore(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const surnameA = tokensA[tokensA.length - 1];
  const surnameB = tokensB[tokensB.length - 1];
  const surnameSim = diceCoefficient(surnameA, surnameB);
  const firstA = tokensA[0];
  const firstB = tokensB[0];
  const initialAligned =
    firstA === firstB ||
    (firstA.length === 1 && firstB.startsWith(firstA)) ||
    (firstB.length === 1 && firstA.startsWith(firstB));
  if (!initialAligned) return 0;
  const firstSim = firstA.length === 1 || firstB.length === 1 ? 0.85 : diceCoefficient(firstA, firstB);
  return 0.65 * surnameSim + 0.35 * firstSim;
}

export function nameSimilarity(left: string, right: string): number {
  const normA = normalizeEntityName(left);
  const normB = normalizeEntityName(right);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const fullDice = diceCoefficient(normA, normB);
  const tokA = normA.split(" ").filter(Boolean);
  const tokB = normB.split(" ").filter(Boolean);
  const compactA = tokA.filter((t) => t.length > 1).join(" ");
  const compactB = tokB.filter((t) => t.length > 1).join(" ");
  const compactDice = compactA && compactB ? diceCoefficient(compactA, compactB) : 0;
  const initScore = tokenInitialScore(tokA, tokB);

  return Number(Math.max(fullDice, compactDice, initScore).toFixed(4));
}
