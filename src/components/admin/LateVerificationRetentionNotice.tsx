"use client";

/** A deleted archive cannot prove that a later event's rental history is complete. */
export function LateVerificationRetentionNotice({ onOpenRental, className, rentalReference, missingCompletion }: { onOpenRental?: () => void; className?: string; rentalReference: string; missingCompletion?: boolean }) {
  return <section className={className} aria-label="Retained verification history" style={{ borderRadius: 16, border: "1px solid #d6ad7840", background: "linear-gradient(135deg, #242321eb, #171819eb)", backdropFilter: "blur(18px)", boxShadow: "inset 0 1px #ffffff0d" }}>
    <strong>Verification history needs review</strong>
    <p>{rentalReference}</p>
    <p>{missingCompletion ? "A retained provider event has no completion time. Review its history; automatic deletion is unavailable." : "A provider event remains protected after the document archive was deleted. Review the rental and its cases; automatic deletion is unavailable."}</p>
    {onOpenRental && <button type="button" style={{ minHeight: 44, padding: "0 14px", border: "1px solid #d6ad7866", borderRadius: 10, background: "#d6ad781a", color: "#f6d4a9", fontWeight: 600 }} onClick={onOpenRental}>Open rental →</button>}
  </section>;
}
