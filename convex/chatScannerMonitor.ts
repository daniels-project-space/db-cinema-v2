import { v } from "convex/values";
import { internalAction, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { chatAttachmentScannerHealth } from "./lib/chatAttachmentScanner";
import { queueOwnerNotification } from "./lib/adminPush";
import { backgroundJobsEnabled } from "./lib/backgroundJobs";

const enabled = () => process.env.CHAT_ATTACHMENT_SCANNER_MONITOR_ENABLED === "enabled";
const key = "scanner";
const leaseMs = 60_000;

// The lease fences delayed checks and lets a later cron recover a crashed run.
export const start = internalMutation({ args: {}, handler: async (ctx) => {
  if (!enabled()) return null;
  const now = Date.now();
  const row = await ctx.db.query("chat_scanner_monitor").withIndex("by_key", q => q.eq("key", key)).first();
  if (row && row.leaseUntil > now) return null;
  const generation = (row?.generation ?? 0) + 1;
  if (row) await ctx.db.patch(row._id, { generation, leaseUntil: now + leaseMs });
  else await ctx.db.insert("chat_scanner_monitor", { key, generation, leaseUntil: now + leaseMs, failures: 0 });
  return generation;
} });

export const finish = internalMutation({ args: { generation: v.number(), healthy: v.boolean(), pdf: v.optional(v.boolean()) }, handler: async (ctx, args) => {
  if (!enabled()) return;
  const row = await ctx.db.query("chat_scanner_monitor").withIndex("by_key", q => q.eq("key", key)).first();
  const now = Date.now();
  if (!row || row.generation !== args.generation || row.leaseUntil <= now) return;
  if (args.healthy) {
    if (row.incident !== undefined) await queueOwnerNotification(ctx, {
      eventKey: `chat-scanner:recovered:${row.incident}`, kind: "operational_alert",
      title: "Chat file scanner recovered", body: "The file security scanner is responding again.",
    });
    let pdfFailures = row.pdfFailures ?? 0;
    let pdfIncident = row.pdfIncident;
    let pdfRecovered = row.pdfRecovered;
    if (process.env.CHAT_ATTACHMENT_SCANNER_MONITOR_PDF_ENABLED === "enabled") {
      if (args.pdf) {
        if (pdfIncident !== undefined) await queueOwnerNotification(ctx, {
          eventKey: `chat-scanner:pdf-recovered:${pdfIncident}`, kind: "operational_alert",
          title: "PDF file checks recovered", body: "The scanner's PDF checks are available again.",
        });
        pdfFailures = 0;
        if (pdfIncident !== undefined) pdfRecovered = pdfIncident;
        pdfIncident = undefined;
      } else {
        pdfFailures = Math.min(pdfFailures + 1, 2);
        if (pdfFailures === 2 && pdfIncident === undefined) {
          pdfIncident = args.generation;
          pdfRecovered = undefined;
          await queueOwnerNotification(ctx, { eventKey: `chat-scanner:pdf-unavailable:${pdfIncident}`, kind: "operational_alert",
            title: "PDF file checks unavailable", body: "Check the scanner's PDF configuration. Image checks are still responding." });
        }
      }
    } else { pdfFailures = 0; pdfIncident = undefined; pdfRecovered = undefined; }
    await ctx.db.patch(row._id, { failures: 0, incident: undefined, recovered: row.incident ?? row.recovered, healthy: true, pdfFailures, pdfIncident, pdfRecovered, pdfHealthy: args.pdf === true, leaseUntil: 0, checkedAt: now });
  } else {
    const failures = Math.min(row.failures + 1, 2);
    let incident = row.incident;
    if (failures === 2 && incident === undefined) {
      incident = args.generation;
      await queueOwnerNotification(ctx, { eventKey: `chat-scanner:unavailable:${incident}`, kind: "operational_alert",
        title: "Chat file scanner unavailable", body: "File security checks are unavailable. Check the scanner service." });
    }
    await ctx.db.patch(row._id, { failures, incident, recovered: incident !== undefined ? undefined : row.recovered, healthy: false, pdfFailures: 0, leaseUntil: 0, checkedAt: now });
  }
} });

export const check = internalAction({ args: {}, handler: async (ctx) => {
    if (!backgroundJobsEnabled()) return;
  if (!enabled()) return;
  const generation = await ctx.runMutation((internal as any).chatScannerMonitor.start, {});
  if (generation === null) return;
  const health = await chatAttachmentScannerHealth();
  await ctx.runMutation((internal as any).chatScannerMonitor.finish, { generation, healthy: health !== null, ...(health ? { pdf: health.pdf } : {}) });
} });
