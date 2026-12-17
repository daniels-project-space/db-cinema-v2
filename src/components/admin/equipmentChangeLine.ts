import { requestDate, rentalTitle } from "@/lib/rentalPresentation";

export type EquipmentChangeLine = {
  listingId: string;
  lineInstanceId?: string;
  title: string;
  qty: number;
  start?: number;
  end?: number;
  pickupTime?: string | null;
  returnTime?: string | null;
  lineTotal?: number;
  dailyRate?: number | null;
};

const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

function equipmentChangeLineLabel(line: EquipmentChangeLine) {
  const start = requestDate(line.start);
  const end = requestDate(line.end);
  const dates = start && end ? start.getTime() === end.getTime()
    ? dateLabel.format(start)
    : dateLabel.formatRange(start, end)
    : undefined;
  const times = line.pickupTime && line.returnTime ? `Pickup ${line.pickupTime} / Return ${line.returnTime}`
    : line.pickupTime ? `Pickup ${line.pickupTime}`
    : line.returnTime ? `Return ${line.returnTime}` : undefined;
  return [`${line.qty} × ${rentalTitle(line.title)}`, dates, times && `${times} (London)`].filter(Boolean).join(" · ");
}

export function equipmentChangeLineLabels(lines: EquipmentChangeLine[]) {
  const labels = lines.map(equipmentChangeLineLabel);
  const occurrences = new Map<string, number>();
  for (const label of labels) occurrences.set(label, (occurrences.get(label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return labels.map(label => {
    const total = occurrences.get(label) ?? 1;
    if (total === 1) return label;
    const position = (seen.get(label) ?? 0) + 1;
    seen.set(label, position);
    return `${label} · Entry ${position} of ${total}`;
  });
}

export function equipmentChangeLinesKey(lines: EquipmentChangeLine[]) {
  return JSON.stringify(lines.map(line => [
    line.lineInstanceId, line.listingId, line.title, line.qty,
    line.start, line.end, line.lineTotal, line.dailyRate,
    { pickupTime: line.pickupTime, returnTime: line.returnTime },
  ]));
}
