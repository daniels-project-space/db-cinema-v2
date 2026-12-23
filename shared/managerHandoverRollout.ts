// A cached Manager revision and local conflict markers do not prove current
// master stock. Keep new Manager handovers closed until the paired stock
// authority/lease and cross-system handover protocol have been qualified.
export const MANAGER_HANDOVER_ENABLED = false;
// A separate fence-readiness switch prevents enabling the user-facing flow
// before authenticated Manager lease inspection and every stock writer have
// been qualified. There is currently no handover-time stock authority.
export const MANAGER_HANDOVER_STOCK_FENCE_READY = false;
// Optional evidence capture adds indexed mapping reads to checkout. Keep it
// separate and off until its latency, limits and failure handling qualify.
export const HANDOVER_MANIFEST_CAPTURE_ENABLED = false;
