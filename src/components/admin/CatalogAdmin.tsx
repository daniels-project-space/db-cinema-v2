"use client";

import { useMemo, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";

const input = "mt-1 w-full min-w-0 rounded-lg border border-white/10 bg-black/30 px-2.5 py-2 text-sm text-white/85 outline-none focus:border-accent-500/60";
const PRICE_KEYS = [["daily", "Daily £"], ["day3", "3-day £/day"], ["day3Total", "3-day total £"], ["day7", "7-day £/day"], ["day7Total", "7-day total £"], ["day14", "14-day £/day"], ["day30", "30-day £/day"]] as const;
type PriceKey = (typeof PRICE_KEYS)[number][0];

function errorText(error: unknown, fallback: string) {
  return error instanceof Error ? error.message.replace(/^[\s\S]*Uncaught Error: /, "").split("\n")[0] : fallback;
}

/** /admin Catalog & inventory: edit listings and physical inventory items without code. */
export function CatalogAdmin({ token }: { token: string }) {
  const data = useQuery(api.catalogAdmin.list, { token });
  const [view, setView] = useState<"listings" | "items">("listings");
  if (data && !data.authorized) return null;
  return (
    <section data-testid="catalog-admin" className="rounded-3xl border border-white/[0.07] bg-[#141414] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white/90">Catalog &amp; inventory</h2>
          <p className="mt-1 text-xs leading-5 text-white/45">Edit listings and stock items. Changes show across the site straight away and survive the regular catalog sync.</p>
        </div>
        <div className="flex gap-2" role="group" aria-label="Catalog view">
          {(["listings", "items"] as const).map((value) => (
            <button key={value} type="button" data-testid={"catalog-view-" + value} aria-pressed={view === value} onClick={() => setView(value)} className={"rounded-lg px-3 py-2 text-xs " + (view === value ? "bg-white text-black" : "bg-white/5 text-white/60")}>
              {value === "listings" ? "Listings" : "Inventory items"}
            </button>
          ))}
        </div>
      </div>
      {!data ? <p className="mt-4 text-xs text-white/45">Loading catalog…</p> : view === "listings" ? <Listings token={token} rows={data.listings} /> : <Units token={token} rows={data.units} />}
    </section>
  );
}

type ListingRow = Extract<NonNullable<ReturnType<typeof useQuery<typeof api.catalogAdmin.list>>>, { authorized: true }>["listings"][number];
type UnitRow = Extract<NonNullable<ReturnType<typeof useQuery<typeof api.catalogAdmin.list>>>, { authorized: true }>["units"][number];

function Listings({ token, rows }: { token: string; rows: ListingRow[] }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "marketing" | "bookable" | "hidden">("all");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const categories = useMemo(() => [...new Set(rows.map((r) => r.category))].sort(), [rows]);
  const term = search.trim().toLowerCase();
  const shown = rows.filter((r) =>
    (!term || r.title.toLowerCase().includes(term) || r.slug.toLowerCase().includes(term)) &&
    (!category || r.category === category) &&
    (filter === "all" || (filter === "marketing" ? r.marketingOnly : filter === "bookable" ? r.bookable : !r.active)));
  return (
    <div className="mt-4 space-y-3">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <input data-testid="catalog-search" aria-label="Search listings" placeholder="Search listings" value={search} onChange={(e) => setSearch(e.target.value)} className={input} />
        <select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)} className={input}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        {([["all", "All"], ["marketing", "Marketing only"], ["bookable", "Bookable"], ["hidden", "Hidden"]] as const).map(([value, label]) => (
          <button key={value} type="button" data-testid={"catalog-filter-" + value} aria-pressed={filter === value} onClick={() => setFilter(value)} className={"rounded-lg px-3 py-2 text-xs " + (filter === value ? "bg-white text-black" : "bg-white/5 text-white/60")}>{label}</button>
        ))}
        <span data-testid="catalog-listing-count" className="self-center text-xs text-accent-300">{shown.length} of {rows.length} listings · {rows.filter((r) => r.marketingOnly).length} marketing only</span>
      </div>
      <ul className="space-y-2">
        {shown.map((row) => (
          <li key={row._id} data-catalog-listing={row._id} className="rounded-xl border border-white/10 bg-white/[0.02]">
            <div className="flex flex-wrap items-center gap-3 p-3">
              <button type="button" onClick={() => setOpen(open === row._id ? null : row._id)} aria-expanded={open === row._id} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm text-white/85">{row.title}</span>
                <span className="mt-0.5 block text-[11px] text-white/40">{row.category} · £{row.pricing.daily}/day · {row.active ? "Visible" : "Hidden"} · {row.bookable ? "Bookable" : "Not bookable"}{row.editedAt ? " · edited in admin" : ""}</span>
              </button>
              <MarketingSwitch token={token} row={row} />
            </div>
            {open === row._id && <ListingEditor token={token} row={row} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function MarketingSwitch({ token, row }: { token: string; row: ListingRow }) {
  const save = useAction(api.marketingAdmin.saveThroughManager);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function flip() {
    setBusy(true); setError("");
    try {
      const result = await save({ token, requestId: crypto.randomUUID(), changes: [{ listingId: row._id, marketingOnly: !row.marketingOnly, ...(row.marketingUpdatedAt === null ? {} : { expectedUpdatedAt: row.marketingUpdatedAt }) }] });
      if ("status" in result) setError(result.status === "conflict" ? "This tag changed elsewhere. Reload and try again." : result.message);
    } catch (e) { setError(errorText(e, "Could not change marketing-only.")); }
    finally { setBusy(false); }
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" role="switch" aria-checked={row.marketingOnly} data-testid="catalog-marketing-toggle" disabled={busy} onClick={flip}
        className={"flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs disabled:opacity-50 " + (row.marketingOnly ? "border-amber-500/60 bg-amber-500/10 text-amber-300" : "border-emerald-400/40 bg-emerald-400/10 text-emerald-200")}>
        <span aria-hidden="true" className={"h-2.5 w-2.5 rounded-full " + (row.marketingOnly ? "bg-amber-400" : "bg-emerald-300")} />
        {busy ? "Saving…" : row.marketingOnly ? "Marketing only" : "Bookable listing"}
      </button>
      {error && <span role="alert" className="max-w-56 text-right text-[11px] text-rose-300">{error}</span>}
    </div>
  );
}

function ListingEditor({ token, row }: { token: string; row: ListingRow }) {
  const update = useMutation(api.catalogAdmin.updateListing);
  const [title, setTitle] = useState(row.title);
  const [category, setCategory] = useState(row.category);
  const [description, setDescription] = useState(row.description);
  const [included, setIncluded] = useState(row.included.join("\n"));
  const [mount, setMount] = useState(row.mount);
  const [deposit, setDeposit] = useState(String(row.depositAmount));
  const [prices, setPrices] = useState<Record<PriceKey, string>>(() => Object.fromEntries(PRICE_KEYS.map(([k]) => [k, row.pricing[k] === undefined ? "" : String(row.pricing[k])])) as Record<PriceKey, string>);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(patch: Record<string, unknown>, done: string) {
    setBusy(true); setStatus("");
    try { await update({ token, listingId: row._id, ...patch }); setStatus(done); }
    catch (e) { setStatus(errorText(e, "Could not save.")); }
    finally { setBusy(false); }
  }

  function saveDetails() {
    const pricing: Partial<Record<PriceKey, number>> = {};
    for (const [key] of PRICE_KEYS) if (prices[key].trim() !== "") pricing[key] = Number(prices[key]);
    if (pricing.daily === undefined) { setStatus("Daily rate is required."); return; }
    void run({
      title, category, description, mount, depositAmount: Number(deposit),
      included: included.split("\n").map((line) => line.trim()).filter(Boolean),
      pricing: pricing as { daily: number },
    }, "Saved listing.");
  }

  return (
    <div data-testid="catalog-listing-editor" className="space-y-3 border-t border-white/10 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" data-testid="catalog-active-toggle" disabled={busy} onClick={() => run({ active: !row.active }, row.active ? "Listing hidden from the site." : "Listing visible on the site.")} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/75 disabled:opacity-50">
          {row.active ? "Visible on site · click to hide" : "Hidden · click to show"}
        </button>
        <a href={"/gear/" + row.slug} target="_blank" rel="noreferrer" className="text-xs text-accent-300 underline">View listing</a>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-xs text-white/55">Title<input data-testid="catalog-title" value={title} onChange={(e) => setTitle(e.target.value)} className={input} /></label>
        <label className="block text-xs text-white/55">Category<input data-testid="catalog-category" value={category} onChange={(e) => setCategory(e.target.value)} className={input} /></label>
      </div>
      <label className="block text-xs text-white/55">Description<textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} className={input} /></label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-xs text-white/55">Included items (one per line)<textarea data-testid="catalog-included" rows={4} value={included} onChange={(e) => setIncluded(e.target.value)} className={input} /></label>
        <div className="grid gap-3">
          <label className="block text-xs text-white/55">Mount / specs<input value={mount} onChange={(e) => setMount(e.target.value)} className={input} /></label>
          <label className="block text-xs text-white/55">Deposit / replacement value £<input data-testid="catalog-deposit" type="number" min={0} step="0.01" value={deposit} onChange={(e) => setDeposit(e.target.value)} className={input} /></label>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {PRICE_KEYS.map(([key, label]) => (
          <label key={key} className="block text-xs text-white/55">{label}<input data-testid={"catalog-price-" + key} type="number" min={0} step="0.01" value={prices[key]} onChange={(e) => setPrices({ ...prices, [key]: e.target.value })} className={input} /></label>
        ))}
      </div>
      {row.units.length > 0 && (
        <p className="text-xs text-white/50">Stock: {row.units.map((u) => u.name + " ×" + u.qty + " (" + (u.quantityOwned ?? "?") + " owned" + (u.active ? "" : ", inactive") + ")").join(", ")}. Change quantities under Inventory items.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" data-testid="catalog-save-listing" disabled={busy} onClick={saveDetails} className="btn-primary px-4 py-2 text-sm disabled:opacity-40">{busy ? "Saving…" : "Save listing"}</button>
        {status && <p role="status" className="text-xs text-white/65">{status}</p>}
      </div>
    </div>
  );
}

function Units({ token, rows }: { token: string; rows: UnitRow[] }) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const shown = rows.filter((r) => !term || r.name.toLowerCase().includes(term) || r.sku.toLowerCase().includes(term));
  return (
    <div className="mt-4 space-y-3">
      <input data-testid="catalog-unit-search" aria-label="Search inventory items" placeholder="Search inventory items" value={search} onChange={(e) => setSearch(e.target.value)} className={input} />
      <p className="text-xs text-accent-300">{shown.length} of {rows.length} inventory items</p>
      <ul className="space-y-2">
        {shown.map((row) => <UnitEditor key={row._id} token={token} row={row} />)}
      </ul>
    </div>
  );
}

function UnitEditor({ token, row }: { token: string; row: UnitRow }) {
  const update = useMutation(api.catalogAdmin.updateUnit);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(row.name);
  const [category, setCategory] = useState(row.category);
  const [notes, setNotes] = useState(row.notes);
  const [qty, setQty] = useState(String(row.quantityOwned));
  const [cost, setCost] = useState(String(row.replacementCost));
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(patch: Record<string, unknown>, done: string) {
    setBusy(true); setStatus("");
    try { await update({ token, unitId: row._id as Id<"inventory_units">, ...patch }); setStatus(done); }
    catch (e) { setStatus(errorText(e, "Could not save.")); }
    finally { setBusy(false); }
  }
  return (
    <li data-catalog-unit={row._id} className="rounded-xl border border-white/10 bg-white/[0.02]">
      <div className="flex flex-wrap items-center gap-3 p-3">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-sm text-white/85">{row.name}</span>
          <span className="mt-0.5 block text-[11px] text-white/40">{row.sku} · {row.quantityOwned} owned · £{row.replacementCost} replacement · {row.active ? "Active" : "Inactive"} · {row.listings.length} listing{row.listings.length === 1 ? "" : "s"}</span>
        </button>
        <button type="button" role="switch" aria-checked={row.active} data-testid="catalog-unit-active" disabled={busy} onClick={() => run({ active: !row.active }, row.active ? "Item deactivated." : "Item activated.")} className={"min-h-9 rounded-full border px-3 text-xs disabled:opacity-50 " + (row.active ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-200" : "border-white/15 text-white/55")}>
          {row.active ? "Active" : "Inactive"}
        </button>
      </div>
      {open && (
        <div data-testid="catalog-unit-editor" className="space-y-3 border-t border-white/10 p-3">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-xs text-white/55">Name<input value={name} onChange={(e) => setName(e.target.value)} className={input} /></label>
            <label className="block text-xs text-white/55">Category<input value={category} onChange={(e) => setCategory(e.target.value)} className={input} /></label>
            <label className="block text-xs text-white/55">Quantity owned<input data-testid="catalog-unit-qty" type="number" min={0} step={1} value={qty} onChange={(e) => setQty(e.target.value)} className={input} /></label>
            <label className="block text-xs text-white/55">Replacement value £<input data-testid="catalog-unit-cost" type="number" min={0} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} className={input} /></label>
          </div>
          <label className="block text-xs text-white/55">Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={input} /></label>
          <p className="text-xs text-white/50">Used by: {row.listings.length ? row.listings.map((l) => l.title).join(", ") : "no listings"}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" data-testid="catalog-save-unit" disabled={busy} onClick={() => run({ name, category, notes, quantityOwned: Number(qty), replacementCost: Number(cost) }, "Saved inventory item.")} className="btn-primary px-4 py-2 text-sm disabled:opacity-40">{busy ? "Saving…" : "Save item"}</button>
            {status && <p role="status" className="text-xs text-white/65">{status}</p>}
          </div>
        </div>
      )}
    </li>
  );
}
