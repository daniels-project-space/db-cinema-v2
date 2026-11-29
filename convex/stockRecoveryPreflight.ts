import { v } from "convex/values";
import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { agreementRequestFingerprint } from "../shared/rentalAgreement";
import { assertStockRecoveryEnabled } from "./lib/sharedStockQuarantine";

export const listOpen = internalQuery({
  args: {},
  handler: async ctx => {
    const [generations, risks] = await Promise.all([
      ctx.db.query("shared_stock_quarantine_generation").withIndex("by_key", q => q.eq("key", "shared-stock")).take(2),
      ctx.db.query("shared_stock_quarantine").withIndex("by_state", q => q.eq("state", "open")).take(51),
    ]);
    if (generations.length !== 1 || !Number.isSafeInteger(generations[0].generation) || generations[0].generation < 1 || !risks.length || risks.length > 50)
      throw Error("Stock recovery set needs reconciliation.");
    const bookings = new Set<string>();
    const entries = [];
    for (const risk of risks) {
      const bookingId = String(risk.bookingId);
      const matches = await ctx.db.query("shared_stock_quarantine").withIndex("by_booking", q => q.eq("bookingId", risk.bookingId)).take(2);
      const booking = await ctx.db.get(risk.bookingId);
      if (bookings.has(bookingId) || matches.length !== 1 || !booking || !Number.isSafeInteger(booking.rmv2Revision ?? 0) ||
          !Number.isSafeInteger(risk.revision) || risk.revision < 0 || risk.revision > (booking.rmv2Revision ?? 0) ||
          !Number.isSafeInteger(risk.generation) || risk.generation < 1 || risk.generation > generations[0].generation ||
          risk.evidenceConflict || !risk.evidenceFingerprint || !/^[a-f0-9]{64}$/.test(risk.evidenceFingerprint))
        throw Error("Stock recovery set needs reconciliation.");
      bookings.add(bookingId);
      entries.push({ bookingId: risk.bookingId, revision: booking.rmv2Revision ?? 0, warningRevision: risk.revision, warningFingerprint: risk.evidenceFingerprint });
    }
    entries.sort((left, right) => String(left.bookingId).localeCompare(String(right.bookingId)));
    return { generation: generations[0].generation, entries };
  },
});

export const inspectBothSystems = internalAction({
  args: { managerEpoch: v.number() },
  handler: async (ctx, args): Promise<{ status: "preflight_only"; recoveryAuthorized: false; count: number }> => {
    if (!Number.isSafeInteger(args.managerEpoch) || args.managerEpoch < 1) throw Error("Invalid Manager stock epoch.");
    const first = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
    const evidence = [];
    for (const entry of first.entries) evidence.push(await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, {
      bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: first.generation,
    }));
    const result = await ctx.runAction((internal as any).sharedStockBridge.send, { request: { operation: "checkRecoveryFenceSet", args: {
      epoch: args.managerEpoch, fences: first.entries.map((entry: any) => ({ bookingId: String(entry.bookingId), revision: entry.warningRevision, fingerprint: entry.warningFingerprint })),
    } } });
    if (result.status !== "confirmed" || result.result?.allocationValidated !== false) throw Error("Manager stock preflight could not be confirmed.");
    const latest = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
    if (agreementRequestFingerprint(first) !== agreementRequestFingerprint(latest)) throw Error("Stock recovery set changed during preflight.");
    for (let index = 0; index < latest.entries.length; index++) {
      const entry = latest.entries[index];
      const current = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, { bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: latest.generation });
      if (current.evidenceFingerprint !== evidence[index].evidenceFingerprint) throw Error("Stock recovery evidence changed during preflight.");
    }
    return { status: "preflight_only", recoveryAuthorized: false, count: latest.entries.length };
  },
});

export const reserveFirstImport = internalAction({
  args: { managerEpoch: v.number() },
  handler: async (ctx, args): Promise<{ status: "reserved_needs_reconciliation"; recoveryAuthorized: false }> => {
    assertStockRecoveryEnabled();
    const preflight = await ctx.runAction((internal as any).stockRecoveryPreflight.inspectBothSystems, args);
    if (preflight?.status !== "preflight_only" || preflight.recoveryAuthorized !== false || preflight.count !== 1)
      throw Error("A single first-import recovery is required.");
    const current = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
    if (current.entries.length !== 1) throw Error("Stock recovery set changed.");
    const entry = current.entries[0];
    const evidence = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, {
      bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: current.generation,
    });
    const items = evidence.windows.map((window: any) => {
      if (window.endExclusive !== true || window.turnaroundBufferMinutes !== 60 || window.end - 3600000 <= window.start)
        throw Error("Recovery needs precise buffered equipment windows.");
      return { itemId: window.managerItemId, start: window.start, returnAt: window.end - 3600000, quantity: window.quantity };
    });
    const payload = { bookingId: String(entry.bookingId), bookingRevision: entry.revision, warningRevision: entry.warningRevision,
      warningFingerprint: entry.warningFingerprint, evidenceFingerprint: evidence.evidenceFingerprint, basisFingerprint: evidence.basisFingerprint, managerEpoch: args.managerEpoch, items };
    const staged = await ctx.runAction((internal as any).sharedStockBridge.send, { request: { operation: "stageRecoveryFirstImport", args: payload } });
    if (staged.status !== "confirmed" || (staged.result?.reservesStock !== false && !(staged.result?.reservesStock === true && staged.result?.replayed === true)) || staged.result?.recoveryAuthorized !== false)
      throw Error("Manager could not stage this recovery.");
    const latest = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
    if (agreementRequestFingerprint(current) !== agreementRequestFingerprint(latest)) throw Error("Stock recovery set changed before reservation.");
    const checked = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, {
      bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: latest.generation,
    });
    if (checked.evidenceFingerprint !== evidence.evidenceFingerprint) throw Error("Stock recovery evidence changed before reservation.");
    const reserved = await ctx.runAction((internal as any).sharedStockBridge.send, { request: { operation: "reserveRecoveryFirstImport", args: payload } });
    if (reserved.status !== "confirmed" || reserved.result?.reservesStock !== true || reserved.result?.recoveryAuthorized !== false)
      throw Error("Manager reservation is uncertain; reconcile before retrying.");
    const recorded = await ctx.runMutation((internal as any).stockRecoveryEvidence.recordReservationReceipt, {
      bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: current.generation, receipt: reserved.result,
    });
    if (!recorded?.recorded || recorded.recoveryAuthorized !== false) throw Error("Manager reservation receipt needs reconciliation.");
    const validateAcknowledgementEvidence = async (phase: string) => {
      const latestSet = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
      if (agreementRequestFingerprint(current) !== agreementRequestFingerprint(latestSet)) throw Error(`Stock recovery set changed ${phase} acknowledgement.`);
      const latestEvidence = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, {
        bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: latestSet.generation,
      });
      if (latestEvidence.evidenceFingerprint !== evidence.evidenceFingerprint) throw Error(`Stock recovery evidence changed ${phase} acknowledgement.`);
    };
    await validateAcknowledgementEvidence("before");
    const acknowledged = await ctx.runAction((internal as any).sharedStockBridge.send, { request: { operation: "ackRecoveryReservation", args: { ...payload, siteGeneration: current.generation } } });
    if (acknowledged.status !== "confirmed" || acknowledged.result?.siteGeneration !== current.generation ||
        acknowledged.result?.reservesStock !== true || acknowledged.result?.recoveryAuthorized !== false)
      throw Error("Manager receipt acknowledgement is uncertain; reconcile before retrying.");
    await validateAcknowledgementEvidence("during");
    return { status: "reserved_needs_reconciliation", recoveryAuthorized: false };
  },
});

export const prepareFinalRelease = internalAction({
  args: { managerEpoch: v.number() },
  handler: async (ctx, args): Promise<{ status: "prepared_only"; releaseAuthorized: false }> => {
    assertStockRecoveryEnabled();
    const current = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
    if (current.entries.length !== 1) throw Error("A single first-import recovery is required.");
    const entry = current.entries[0];
    const evidence = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, { bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: current.generation });
    const successor = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspectReleaseIdentity, { bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: current.generation });
    const items = evidence.windows.map((window: any) => {
      if (window.endExclusive !== true || window.turnaroundBufferMinutes !== 60 || window.end - 3600000 <= window.start)
        throw Error("Recovery needs precise buffered equipment windows.");
      return { itemId: window.managerItemId, start: window.start, returnAt: window.end - 3600000, quantity: window.quantity };
    });
    const result = await ctx.runAction((internal as any).sharedStockBridge.send, { request: { operation: "prepareRecoveryRelease", args: {
      bookingId: String(entry.bookingId), bookingRevision: entry.revision, warningRevision: entry.warningRevision, warningFingerprint: entry.warningFingerprint,
      evidenceFingerprint: evidence.evidenceFingerprint, ...(successor ?? {}), managerEpoch: args.managerEpoch, siteGeneration: current.generation, items,
    } } });
    if (result.status !== "confirmed" || result.result?.releaseAuthorized !== false) throw Error("Manager release preparation needs reconciliation.");
    const latest = await ctx.runQuery((internal as any).stockRecoveryPreflight.listOpen, {});
    if (agreementRequestFingerprint(latest) !== agreementRequestFingerprint(current)) throw Error("Stock recovery set changed during release preparation.");
    const checked = await ctx.runQuery((internal as any).stockRecoveryEvidence.inspect, { bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: latest.generation });
    if (checked.evidenceFingerprint !== evidence.evidenceFingerprint) throw Error("Stock recovery evidence changed during release preparation.");
    const recorded = await ctx.runMutation((internal as any).stockRecoveryEvidence.recordReleasePreparation, {
      bookingId: entry.bookingId, revision: entry.revision, quarantineGeneration: latest.generation, receipt: result.result,
    });
    if (!recorded?.recorded || recorded.releaseAuthorized !== false) throw Error("Release preparation needs reconciliation.");
    return { status: "prepared_only", releaseAuthorized: false };
  },
});
