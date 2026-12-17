export function analyticsExportCoverage(eventsPartial: boolean, purchasesPartial: boolean): string[][] {
  return [
    ["Coverage", "Traffic", eventsPartial ? "Partial: latest 20,000 events only" : "Recorded events in selected period", ""],
    ["Coverage", "Paid bookings", purchasesPartial ? "Partial: latest 10,000 payment records only" : "Recorded payment records in selected period", ""],
    ["Coverage", "Visitor identification", "Only browsers accepting analytics consent; anonymous IDs, not people; known automation excluded", ""],
  ];
}
