"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useOptionalConvexQuery } from "../../lib/useOptionalConvexQuery";
import { useAdminScopedSessionToken } from "./AdminIdentityProvider";
import styles from "./CheckoutAccessoryUnitReviews.module.css";

type Kind = "accessory" | "not_accessory";
type Unit = { _id: string; sku: string; name: string; rmv2ItemId?: string; active: boolean; review?: { kind: Kind; sku: string; name: string; rmv2ItemId?: string } };
type Page = { page: Unit[]; isDone: boolean; continueCursor: string };

/** Mount only inside the dedicated, authenticated admin identity provider. */
export function CheckoutAccessoryUnitReviews() {
  const token = useAdminScopedSessionToken();
  if (!token) return <section className={styles.panel}><h2>Accessory reviews unavailable</h2><p>A secure admin session is required to review inventory.</p></section>;
  return <ScopedReviews key={token} token={token} />;
}

function ScopedReviews({ token }: { token: string }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [selected, setSelected] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind | "">("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const ref = (api as any).checkoutAccessoryUnitReviews;
  const { data, failed } = useOptionalConvexQuery(ref.list, { token, paginationOpts: { numItems: 20, cursor: cursors[cursors.length - 1] } });
  const page = data as Page | undefined;
  const review = useMutation(ref.review);
  const choose = (id: string) => { setSelected(id); setKind(""); setReason(""); setMessage(""); };
  async function save(unit: Unit) {
    if (!kind || !reason.trim() || reason.trim().length > 300 || busy || !unit.active) return;
    setBusy(true); setMessage("");
    try {
      await review({ token, unitId: unit._id, expectedSku: unit.sku, expectedName: unit.name,
        ...(unit.rmv2ItemId === undefined ? {} : { expectedRmv2ItemId: unit.rmv2ItemId }), kind, reason: reason.trim() });
      if (mounted.current) { setSelected(null); setMessage("Review saved."); }
    } catch (error) {
      if (mounted.current) setMessage(error instanceof Error && error.message.includes("inventory unit changed")
        ? "This unit changed. Refresh and review it again." : "Could not save. Check your admin access and try again.");
    } finally { if (mounted.current) setBusy(false); }
  }
  return <section className={styles.panel} aria-labelledby="accessory-review-title">
    <div className={styles.heading}><span className={styles.eyebrow}>INVENTORY</span><h2 id="accessory-review-title">Accessory reviews</h2><p>Review each physical unit. A listing qualifies only when all its units have a current accessory review.</p></div>
    <p className={styles.note}>Check the physical contents. Cameras and lenses are not accessories.</p>
    {message && <p className={styles.message} role="status">{message}</p>}
    {failed ? <p role="alert">Inventory could not be loaded. Check your admin access and try again.</p> : !page ? <p role="status">Loading inventory…</p> : page.page.length === 0 ? <p>No inventory units on this page.</p> : <div className={styles.list}>{page.page.map(unit => {
      const current = unit.review && unit.review.sku === unit.sku && unit.review.name === unit.name && (unit.review.rmv2ItemId ?? null) === (unit.rmv2ItemId ?? null);
      const status = !unit.active ? "Inactive" : !unit.review ? "Needs review" : !current ? "Review again · unit changed" : unit.review.kind === "accessory" ? "Accessory" : "Not eligible";
      return <article className={styles.unit} key={unit._id}><div className={styles.unitTop}><div><h3>{unit.name}</h3><p>SKU {unit.sku}{unit.rmv2ItemId ? ` · Manager ID ${unit.rmv2ItemId}` : ""}</p></div><span className={styles.status}>{status}</span></div>
        {selected !== unit._id ? <button type="button" className={styles.secondary} disabled={!unit.active} onClick={() => choose(unit._id)}>Review unit</button> : <div className={styles.form}><fieldset><legend>What does this unit contain?</legend><label><input type="radio" name={`kind-${unit._id}`} checked={kind === "accessory"} onChange={() => setKind("accessory")} /> Accessories only</label><label><input type="radio" name={`kind-${unit._id}`} checked={kind === "not_accessory"} onChange={() => setKind("not_accessory")} /> Not accessories only</label></fieldset><label className={styles.reason}>What did you check?<textarea value={reason} maxLength={300} onChange={event => setReason(event.target.value)} placeholder="For example, checked the physical contents" /></label><div className={styles.actions}><button type="button" disabled={busy || !kind || !reason.trim()} onClick={() => void save(unit)}>{busy ? "Saving…" : "Save review"}</button><button type="button" className={styles.secondary} disabled={busy} onClick={() => choose("")}>Cancel</button></div></div>}
      </article>;
    })}</div>}
    {page && <nav className={styles.paging} aria-label="Inventory pages"><button type="button" disabled={busy || cursors.length === 1} onClick={() => { setCursors(value => value.slice(0, -1)); choose(""); }}>Previous</button><button type="button" disabled={busy || page.isDone} onClick={() => { setCursors(value => [...value, page.continueCursor]); choose(""); }}>Next</button></nav>}
  </section>;
}
