"use client";

export type AccountHubTab = "bookings" | "kits" | "messages";

export function hubFromSearch(search: string): AccountHubTab | null {
  const tab = new URLSearchParams(search).get("tab");
  if (tab === "bookings" || tab === "kits" || tab === "messages") return tab;
  return null;
}

export function AccountHubTabs({
  active,
  onChange,
}: {
  active: AccountHubTab;
  onChange: (tab: AccountHubTab) => void;
}) {
  const tabs: { id: AccountHubTab; label: string }[] = [
    { id: "bookings", label: "Bookings" },
    { id: "kits", label: "Saved Kits & Details" },
    { id: "messages", label: "Messages" },
  ];
  return (
    <div role="tablist" aria-label="Account sections" className="mt-4 flex flex-wrap gap-2" data-testid="account-hub-tabs">
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={"account-hub-" + tab.id}
          aria-selected={active === tab.id}
          tabIndex={active === tab.id ? 0 : -1}
          className={"rounded-full border px-4 py-2 text-sm " + (active === tab.id ? "border-amber-300 bg-amber-300/15 text-amber-100" : "border-white/10 text-white/70")}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            const next = event.key === "ArrowRight" ? (index + 1) % tabs.length : (index + tabs.length - 1) % tabs.length;
            onChange(tabs[next].id);
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
