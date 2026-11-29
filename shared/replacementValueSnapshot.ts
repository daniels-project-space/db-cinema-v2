export function replacementValueForLine(values: any[] | undefined, line: any): number | undefined {
  if (!Array.isArray(values)) return undefined;
  const rows = values.filter(row => String(row?.listingId) === String(line?.listingId));
  if (!rows.length) return undefined;
  const identified = rows.filter(row => row.version === "line-v1");
  if (identified.length) {
    const identity = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    if (identified.length !== rows.length || typeof line?.lineInstanceId !== "string" || !identity.test(line.lineInstanceId) || identified.some(row => typeof row.lineInstanceId !== "string" || !identity.test(row.lineInstanceId) || !Number.isSafeInteger(row.unitPence) || row.unitPence < 0)) throw Error("The equipment replacement value needs review.");
    const matches = identified.filter(row => row.lineInstanceId === line.lineInstanceId);
    if (matches.length !== 1 || new Set(identified.map(row => row.lineInstanceId)).size !== identified.length) throw Error("The equipment replacement value needs review.");
    return matches[0].unitPence;
  }
  if (rows.length !== 1 || rows[0].version !== undefined || rows[0].lineInstanceId !== undefined || !Number.isSafeInteger(rows[0].unitPence) || rows[0].unitPence < 0) throw Error("The equipment replacement value needs review.");
  return rows[0].unitPence;
}
