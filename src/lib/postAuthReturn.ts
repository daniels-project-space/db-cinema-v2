import { accountFunnelTarget, safeFunnelReturn } from "../../shared/basketLinks";
import { useEffect } from "react";

const KEY = "dbc:account-funnel-return";
const TTL_MS = 24 * 60 * 60 * 1000;

/** Remember an emailed basket across sign-up (including the confirmation-link round trip), then return to it once signed in. */
export function useAccountFunnelReturn(signedIn: boolean) {
  useEffect(() => {
    const target = accountFunnelTarget(window.location.search);
    if (!target.returnTo) return;
    try { window.localStorage.setItem(KEY, JSON.stringify({ to: target.returnTo, at: Date.now() })); } catch {}
  }, []);
  useEffect(() => {
    if (!signedIn) return;
    let saved: { to?: unknown; at?: unknown } | null = null;
    try {
      saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
      window.localStorage.removeItem(KEY);
    } catch {}
    const to = safeFunnelReturn(saved?.to);
    if (to && typeof saved?.at === "number" && Date.now() - saved.at < TTL_MS) window.location.replace(to);
  }, [signedIn]);
}
