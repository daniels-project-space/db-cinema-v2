"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useCart } from "@/components/cart/CartProvider";

function cartLines(items: { listingId: string; slug: string }[]) {
  const counts = new Map<string, { slug: string; itemId: string; quantity: number }>();
  for (const item of items) {
    const prev = counts.get(item.listingId);
    if (prev) prev.quantity += 1;
    else counts.set(item.listingId, { slug: item.slug, itemId: item.listingId, quantity: 1 });
  }
  return [...counts.values()];
}

export function SaveShootKitButton() {
  const account = useAccount();
  const cart = useCart();
  const save = useMutation(api.savedShootKits.save);
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!account.token || !cart.items.length) return null;
  async function persist() {
    try {
      await save({
        token: account.token!,
        name: name.trim() || "My shoot kit",
        items: cartLines(cart.items).map((item) => ({ slug: item.slug, itemId: item.itemId as any, quantity: item.quantity })),
      });
      setMessage("Shoot kit saved.");
      setOpen(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save this kit.");
    }
  }
  return (
    <div className="mt-3" data-testid="save-shoot-kit">
      {!open ? (
        <button type="button" className="rounded-full border border-white/15 px-4 py-2 text-sm text-white" onClick={() => setOpen(true)}>Save as Shoot Kit</button>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input aria-label="Shoot kit name" className="input w-48 text-sm" placeholder="Docu A-Cam + Sound" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="button" className="rounded-full bg-accent-500 px-4 py-2 text-sm font-semibold text-white" onClick={() => void persist()}>Save kit</button>
        </div>
      )}
      {message && <p role="status" className="mt-2 text-xs text-white/65">{message}</p>}
    </div>
  );
}

export function MyShootKits() {
  const account = useAccount();
  const kits = useQuery(api.savedShootKits.mine, account.token ? { token: account.token } : "skip");
  const rename = useMutation(api.savedShootKits.rename);
  const remove = useMutation(api.savedShootKits.remove);
  const [note, setNote] = useState<string | null>(null);
  if (!account.token) return null;

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-5" data-testid="my-shoot-kits">
      <h2 className="font-medium text-white">My Shoot Kits</h2>
      <p className="mt-1 text-xs text-white/45">Saved kits for returning shoots. Share a producer link without sharing your account.</p>
      <div className="mt-4 space-y-3">
        {(kits ?? []).map((kit) => (
          <article key={kit.id} className="rounded-xl border border-white/10 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="mr-auto text-sm text-white">{kit.name}</strong>
              <button type="button" className="text-xs text-amber-200 underline" onClick={() => {
                const next = window.prompt("Rename shoot kit", kit.name);
                if (next) void rename({ token: account.token!, kitId: kit.id, name: next });
              }}>Rename</button>
              <button type="button" className="text-xs text-white/55 underline" onClick={() => void remove({ token: account.token!, kitId: kit.id })}>Delete</button>
            </div>
            <p className="mt-1 text-xs text-white/45">{kit.items.length} item{kit.items.length === 1 ? "" : "s"}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <a className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-white" href={"/cart?savedKit=" + encodeURIComponent(kit.shareToken)}>Load kit</a>
              <button type="button" className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-white" onClick={() => {
                const link = window.location.origin + "/cart?savedKit=" + encodeURIComponent(kit.shareToken);
                void navigator.clipboard.writeText(link).then(() => setNote("Producer share link copied."));
              }}>Copy Producer Share Link</button>
            </div>
          </article>
        ))}
        {kits && kits.length === 0 && <p className="text-sm text-white/45">No saved shoot kits yet. Save one from your basket.</p>}
      </div>
      {note && <p role="status" className="mt-3 text-xs text-white/65">{note}</p>}
    </section>
  );
}

export function SharedKitLoader() {
  const cart = useCart();
  const [token, setToken] = useState<string | null>(null);
  const kit = useQuery(api.savedShootKits.byShareToken, token ? { shareToken: token } : "skip");
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("savedKit");
    if (value) setToken(value);
  }, []);
  if (!token) return null;
  if (kit === undefined) return <p className="mb-4 text-sm text-white/50">Loading shared kit…</p>;
  if (!kit) return <p className="mb-4 text-sm text-white/50">This shared kit link is no longer available.</p>;
  const daily = kit.items.reduce((sum, item) => sum + (item.dailyRate ?? 0) * item.quantity, 0);
  return (
    <section className="mb-6 rounded-2xl border border-white/10 bg-white/[0.025] p-5" data-testid="shared-shoot-kit">
      <h2 className="font-display text-2xl text-white">{kit.name}</h2>
      <ul className="mt-3 space-y-1 text-sm text-white/75">
        {kit.items.map((item, index) => (
          <li key={item.slug + index}>{item.quantity} × {item.title}{item.dailyRate != null ? " · £" + item.dailyRate + "/day" : ""}</li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-white">Daily rate preview: £{daily}/day</p>
      <button type="button" className="mt-4 rounded-full bg-accent-500 px-4 py-2 text-sm font-semibold text-white" onClick={() => {
        const start = cart.items[0]?.start ?? new Date().toISOString().slice(0, 10);
        const end = cart.items[0]?.end ?? start;
        for (const item of kit.items) {
          if (!item.listingId) continue;
          for (let i = 0; i < item.quantity; i++) {
            cart.add({
              listingId: String(item.listingId),
              slug: item.slug,
              title: item.title,
              heroImage: null,
              start,
              end,
              days: 1,
              perDay: item.dailyRate ?? 0,
              total: item.dailyRate ?? 0,
              deposit: 0,
            });
          }
        }
        setNote("Kit loaded into your basket.");
      }}>Load Kit into Cart / Book Now</button>
      {note && <p role="status" className="mt-2 text-xs text-white/65">{note}</p>}
    </section>
  );
}
