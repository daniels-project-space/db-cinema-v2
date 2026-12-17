export type GafferWidgetDraft = { text: string; requestId?: string };

export function gafferWidgetDraftKey(accountId: string, bookingId: string | null) {
  return `dbc-gaffer-widget-draft-v1:${JSON.stringify([accountId, bookingId])}`;
}

export function readGafferWidgetDraft(accountId: string, bookingId: string | null): GafferWidgetDraft | null {
  try {
    const raw = sessionStorage.getItem(gafferWidgetDraftKey(accountId, bookingId));
    if (!raw) return null;
    const draft: Partial<GafferWidgetDraft> | null = JSON.parse(raw);
    if (typeof draft?.text !== "string" || !draft.text.trim() || draft.text.length > 2000) return null;
    const requestId = typeof draft.requestId === "string" && /^[a-zA-Z0-9_-]{16,80}$/.test(draft.requestId) ? draft.requestId : undefined;
    return { text: draft.text, requestId };
  } catch {
    return null;
  }
}

export function writeGafferWidgetDraft(accountId: string, bookingId: string | null, draft: GafferWidgetDraft | null) {
  try {
    const key = gafferWidgetDraftKey(accountId, bookingId);
    if (draft?.text.trim()) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // The composer still works in memory when the browser denies storage.
  }
}
