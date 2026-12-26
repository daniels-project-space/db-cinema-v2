"use client";
import { useState } from "react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { api } from "@cvx/_generated/api";

export type CustomerConversationTarget = { kind: "chat"; accountId: string; bookingId?: string | null } | { kind: "email"; threadId: string };

function when(at: number) {
  const diff = Date.now() - at;
  if (diff < 60_000) return "now";
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`;
  return new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
}

/** Admin Messages grouped by customer: one card per person with every chat and email thread. */
export function CustomerConversations({ token, onOpen }: { token: string; onOpen: (target: CustomerConversationTarget) => void }) {
  const [search, setSearch] = useState("");
  const { data: result, failed } = useOptionalConvexQuery(api.unifiedContact.adminCustomerConversations, { token, ...(search.trim() ? { search: search.trim() } : {}) });
  if (failed || (result && !result.authorized)) return null;
  return <CustomerConversationsView groups={result?.groups} search={search} onSearch={setSearch} onOpen={onOpen} />;
}

type Group = { key: string; name: string; email: string | null; accountId: string | null; updatedAt: number; unread: number;
  conversations: ({ kind: "chat"; accountId: string; bookingId?: string | null; unread: number; lastMessage?: string | null; channel: string } | { kind: "email"; threadId: string; bookingId?: string | null; unread: number; lastMessage?: string | null; channel: string })[] };

export function CustomerConversationsView({ groups: loaded, search, onSearch, onOpen }: { groups: Group[] | undefined; search: string; onSearch: (value: string) => void; onOpen: (target: CustomerConversationTarget) => void }) {
  const result = loaded === undefined ? undefined : { groups: loaded };
  const groups = loaded ?? [];
  return <section data-testid="customer-conversations" aria-label="Conversations by customer" className="mb-4 min-w-0 rounded-3xl border border-amber-100/15 bg-[radial-gradient(ellipse_at_0%_0%,rgba(255,206,128,.08),transparent_50%),rgba(15,15,17,.85)] p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-amber-100/55">Messages · by customer</p>
        <h3 className="text-base font-semibold text-white">Everyone’s conversations in one place</h3>
      </div>
      <input value={search} onChange={e => onSearch(e.target.value)} aria-label="Search customers" placeholder="Search name or email" className="min-h-11 w-full min-w-0 rounded-xl border border-white/10 bg-black/30 px-3 text-sm text-white placeholder:text-white/30 outline-none focus:border-amber-200/50 sm:w-64" />
    </div>
    {result === undefined ? <p className="mt-3 text-xs text-white/45">Loading conversations…</p>
      : !groups.length ? <p className="mt-3 text-xs text-white/45">No conversations match.</p>
      : <ul className="mt-3 grid max-h-[26rem] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
        {groups.map(group => <li key={group.key} data-testid="customer-conversation-group" className="min-w-0 rounded-2xl border border-white/[.08] bg-white/[.03] p-3">
          <div className="flex items-start gap-2.5">
            <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#ffda90] to-[#a46f3c] text-sm font-bold text-[#21170e]">{(group.name || "?").trim().charAt(0).toUpperCase()}</span>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2"><strong className="truncate text-sm text-white">{group.name}</strong>{group.unread > 0 && <span className="shrink-0 rounded-full bg-amber-300 px-1.5 text-[10px] font-bold leading-4 text-[#21170e]">{group.unread}</span>}</p>
              <p className="truncate text-[11px] text-white/45">{group.email ?? "No email on file"}{group.accountId ? " · member" : " · email only"}</p>
            </div>
            <span className="shrink-0 text-[10px] text-white/40">{when(group.updatedAt)}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {group.conversations.slice(0, 5).map(conversation => {
              const key = conversation.kind === "email" ? `e:${conversation.threadId}` : `c:${conversation.accountId}:${conversation.bookingId ?? ""}`;
              return <button key={key} type="button" title={conversation.lastMessage ?? undefined}
                onClick={() => onOpen(conversation.kind === "email" ? { kind: "email", threadId: conversation.threadId } : { kind: "chat", accountId: conversation.accountId, bookingId: conversation.bookingId })}
                className={`inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 ${conversation.unread > 0 ? "border-amber-200/40 bg-amber-100/[.1] text-amber-50" : "border-white/10 bg-black/20 text-white/70 hover:text-white"}`}>
                <span aria-hidden="true" className="text-[9px] font-semibold uppercase tracking-wide opacity-70">{conversation.kind === "email" ? "Mail" : "Chat"}</span>
                <span className="truncate">{conversation.bookingId ? "Rental" : "General"} · {conversation.channel.replace("via ", "")}</span>
              </button>;
            })}
          </div>
        </li>)}
      </ul>}
  </section>;
}

/** Admin pill: is the renter reading this chat right now (reply emails pause while they are). */
export function RenterChatPresencePill({ token, accountId, bookingId }: { token: string; accountId: string; bookingId?: string }) {
  const { data: presence } = useOptionalConvexQuery(api.unifiedContact.adminChatPresence, { token, accountId: accountId as any, ...(bookingId ? { bookingId: bookingId as any } : {}) });
  if (!presence?.authorized) return null;
  return <RenterChatPresenceView active={presence.active} lastActiveAt={presence.lastActiveAt} />;
}

export function RenterChatPresenceView({ active, lastActiveAt }: { active: boolean; lastActiveAt: number | null }) {
  const presence = { active, lastActiveAt };
  return <p data-testid="renter-chat-presence" role="status" className={`mb-2 inline-flex min-h-8 items-center gap-2 rounded-full border px-3 text-[11px] font-semibold ${presence.active ? "border-emerald-200/30 bg-emerald-200/[.07] text-emerald-50" : "border-white/10 bg-white/[.03] text-white/55"}`}>
    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${presence.active ? "bg-emerald-300 shadow-[0_0_8px_rgba(110,231,183,.8)]" : "bg-white/30"}`} />
    {presence.active ? "In web chat now · reply emails paused" : presence.lastActiveAt ? `Away · replies also email a chat link` : "Not in web chat yet · replies email a chat link"}
  </p>;
}
