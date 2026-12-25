import previous from "./2026-12-v37";

// Prospective only. New bookings may be assessed for cosmetic damage under DB's judgement.
// Historical signed versions, including 2026-12-v37, stay unchanged.
const judgement = " Cosmetic damage may also be claimed under our judgement.";

const current = Object.fromEntries(Object.entries(previous).map(([kind, document]) => {
  if (kind !== "deposit-agreement") return [kind, document];
  return [kind, {
    ...document,
    updated: "December 2026",
    sections: document.sections.map(section => section.h === "2. Future-claim ceiling and permitted reasons" && !section.p.includes("under our judgement")
      ? { ...section, p: section.p + judgement }
      : section),
  }];
})) as typeof previous;

export default current;
