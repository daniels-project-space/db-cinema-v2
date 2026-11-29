type CreditKind = "refund" | "earned";
type Allocation = { creditId: string; kind: CreditKind; amount: number };
type LineSource = Allocation & { lineIndex: number };

function pence(amount: number): number {
  const value = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(value) || Math.abs(amount * 100 - value) > 0.000001) throw Error("Invalid frozen credit amount");
  return value;
}

export function validateFrozenCreditProvenanceV1(input: {
  lineCredit: number[];
  nonItemCredit: number;
  allocations: Allocation[];
  sources: LineSource[];
}): void {
  const expectedBySource = new Map<string, number>();
  const actualBySource = new Map<string, number>();
  const actualByLine = new Map<number, number>();
  const sourceKey = (row: Allocation) => {
    if (!row.creditId || !["earned", "refund"].includes(row.kind)) throw Error("Invalid frozen credit source");
    return JSON.stringify([String(row.creditId), row.kind]);
  };
  for (const row of input.allocations) {
    const key = sourceKey(row), amount = pence(row.amount);
    if (!amount || expectedBySource.has(key)) throw Error("Invalid frozen credit allocation");
    expectedBySource.set(key, amount);
  }
  for (const row of input.sources) {
    const key = sourceKey(row), amount = pence(row.amount);
    if (!amount || !Number.isSafeInteger(row.lineIndex) || row.lineIndex < -1 || row.lineIndex >= input.lineCredit.length) throw Error("Invalid frozen credit line source");
    const sourceTotal = (actualBySource.get(key) ?? 0) + amount;
    const lineTotal = (actualByLine.get(row.lineIndex) ?? 0) + amount;
    if (!Number.isSafeInteger(sourceTotal) || !Number.isSafeInteger(lineTotal)) throw Error("Frozen credit total is too large");
    actualBySource.set(key, sourceTotal);
    actualByLine.set(row.lineIndex, lineTotal);
  }
  if (expectedBySource.size !== actualBySource.size || [...expectedBySource].some(([key, amount]) => actualBySource.get(key) !== amount)) throw Error("Frozen credit sources do not balance");
  if ((actualByLine.get(-1) ?? 0) !== pence(input.nonItemCredit) || input.lineCredit.some((amount, index) => (actualByLine.get(index) ?? 0) !== pence(amount))) throw Error("Frozen credit lines do not balance");
}
