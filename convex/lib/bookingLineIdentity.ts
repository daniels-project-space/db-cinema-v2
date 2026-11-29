type IdentifiedLine = { lineInstanceId?: string };

export function reservedBookingLineIdentities(lines: IdentifiedLine[], retired: string[] = []): IdentifiedLine[] {
  const reserved = [...lines, ...retired.map(lineInstanceId => ({ lineInstanceId }))];
  assertBookingLineIdentities(reserved);
  return reserved;
}

export function assertBookingLineIdentities(lines: IdentifiedLine[]) {
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.lineInstanceId === undefined) continue;
    if (typeof line.lineInstanceId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(line.lineInstanceId) || seen.has(line.lineInstanceId)) {
      throw Error("The rental item identities need review.");
    }
    seen.add(line.lineInstanceId);
  }
}

export function withNewBookingLineIdentity<T extends object>(line: T, existing: IdentifiedLine[]): T & { lineInstanceId: string } {
  assertBookingLineIdentities(existing);
  const digits = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  digits[12] = "4";
  digits[16] = (8 + Math.floor(Math.random() * 4)).toString(16);
  const hex = digits.join("");
  const lineInstanceId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const identified = { ...line, lineInstanceId };
  assertBookingLineIdentities([...existing, identified]);
  return identified;
}

export function identifyNewBookingLines<T extends object>(lines: T[]): (T & { lineInstanceId: string })[] {
  const identified: (T & { lineInstanceId: string })[] = [];
  for (const line of lines) identified.push(withNewBookingLineIdentity(line, identified));
  return identified;
}

export function identifyExistingBookingLines<T extends IdentifiedLine>(lines: T[], retired: string[] = []): T[] {
  const reserved = reservedBookingLineIdentities(lines, retired);
  return lines.map(line => {
    if (line.lineInstanceId !== undefined) return line;
    const identified = withNewBookingLineIdentity(line, reserved);
    reserved.push(identified);
    return identified;
  });
}
