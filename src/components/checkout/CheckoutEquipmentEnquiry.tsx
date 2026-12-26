"use client";

import { useEffect, useState, useRef } from "react";
import { IconCheck, IconArrowRight } from "@/components/icons";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { rentalDate } from "@/lib/rentalPresentation";
import { displayListingTitle } from "../../../shared/verifiedRentalCopy";
import styles from "@/app/checkout/checkout.module.css";

export type EquipmentEnquiryLine = { key: string; listingId: string; title: string; start: number; end: number };

export function CheckoutEquipmentEnquiry({ token, bookingId, href, lines, disabled }: {
  token: string;
  bookingId: Id<"bookings">;
  href: string;
  lines: EquipmentEnquiryLine[];
  disabled: boolean;
}) {
  const requestAddition = useMutation(api.rentalRequests.requestAdditionReview);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<"draft" | "sending" | "sent" | "retry">("draft");
  const [selectedKeys, setSelectedKeys] = useState(() => new Set(lines.length === 1 ? [lines[0].key] : []));
  const selectedLines = lines.filter(line => selectedKeys.has(line.key));
  const attempt = useRef<string | null>(null);
  const sending = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const receipt = useRef<HTMLAnchorElement>(null);
  const panelId = `checkout-enquiry-${bookingId}`;

  async function send() {
    if (sending.current || disabled || status === "sent" || !selectedLines.length) return;
    sending.current = true;
    setStatus("sending");
    try {
      await requestAddition({
        token, bookingId, requestId: attempt.current ?? (attempt.current = crypto.randomUUID()),
        lines: selectedLines.map(({ listingId, start, end }) => ({ listingId: listingId as Id<"listings">, start, end })),
      });
      setStatus("sent");
    } catch {
      setStatus("retry");
    } finally {
      sending.current = false;
    }
  }

  useEffect(() => {
    if (!open) return;
    if (status === "sent") receipt.current?.focus();
    if (status === "draft" || status === "retry") submitButton.current?.focus();
  }, [open, status]);

  return <>
    <button ref={button} type="button" className={styles.overlapSeparate} data-testid="checkout-enquiry-open"
      disabled={disabled || status === "sending"} aria-expanded={open} aria-controls={panelId}
      onClick={() => setOpen(previous => !previous)}>{status === "sent" ? "View sent enquiry" : "Ask to add gear"}</button>
    <div id={panelId} className={styles.enquiryPanel} hidden={!open}>
      {open && (status === "sent" ? <div className={styles.enquiryActions}>
        <p role="status" data-testid="checkout-enquiry-sent"><IconCheck aria-hidden="true" /> Enquiry sent</p>
        <a ref={receipt} className={styles.overlapLink} href={href}>Open rental chat <IconArrowRight aria-hidden="true" /></a>
      </div> : <>
        <strong>Choose gear to add</strong>
        <ul className={styles.enquiryLines}>
          {lines.map(line => <li key={line.key}>
            <label className="flex min-w-0 items-center gap-2">
              <input type="checkbox" className="size-4 shrink-0 accent-accent-400" checked={selectedKeys.has(line.key)}
                disabled={disabled || status !== "draft"} onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  setSelectedKeys(previous => {
                    const selected = new Set(previous);
                    if (checked) selected.add(line.key);
                    else selected.delete(line.key);
                    return selected;
                  });
                }} />
              <span className="min-w-0 break-words">{displayListingTitle(line.title)}</span>
            </label><small>{rentalDate(line.start, line.end)}</small>
          </li>)}
        </ul>
        <p>The team will check if these items can be added. Your booking stays as it is.</p>
        {status === "retry" && <p role="alert">Couldn’t confirm the enquiry. Try again or open the rental chat.</p>}
        <div className={styles.enquiryActions}>
          <button type="button" className={styles.overlapLink} disabled={disabled || status === "sending"}
            onClick={() => { setOpen(false); button.current?.focus(); }}>Back</button>
          <button ref={submitButton} type="button" className={styles.overlapSeparate} data-testid="checkout-enquiry-send"
            disabled={disabled || status === "sending" || !selectedLines.length} onClick={() => void send()}>
            {status === "sending" ? "Sending…" : status === "retry" ? "Try sending again" : "Send enquiry"}
          </button>
        </div>
      </>)}
    </div>
  </>;
}
