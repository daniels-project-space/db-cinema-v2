import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { AssessmentStatementDocument, InvoiceDocument, ReturnStatementDocument } from "@/lib/invoice/InvoiceDocument";
import { SwapAdjustmentDocument } from "@/lib/invoice/SwapAdjustmentDocument";
import { DeliveryAdjustmentDocument } from "@/lib/invoice/DeliveryAdjustmentDocument";
import { PriceAdjustmentDocument } from "@/lib/invoice/PriceAdjustmentDocument";
import { AdditionInvoiceDocument } from "@/lib/invoice/AdditionInvoiceDocument";
import { ExtensionInvoiceDocument } from "@/lib/invoice/ExtensionInvoiceDocument";
import type { PriceAdjustmentInvoice } from "../../../../../shared/priceAdjustmentInvoice";
import type { RentalAdditionInvoice } from "../../../../../shared/rentalAdditionInvoice";
import type { RentalExtensionInvoice } from "../../../../../shared/rentalExtensionInvoice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const sp = req.nextUrl.searchParams;
  const authorization = req.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : sp.get("token") ?? undefined;
  const key = req.headers.get("x-invoice-key") ?? undefined;
  const expectedAccountId = sp.get("expectedAccountId");
  const phase = sp.get("phase");
  if (expectedAccountId !== null && (!expectedAccountId || !authorization?.startsWith("Bearer ") || key || (phase !== null && phase !== "return" && phase !== "price-adjustment" && phase !== "staff-delivery-receipt"))) {
    return new Response("Not found or unauthorized", { status: 403 });
  }

  const convex = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convex) return new Response("not configured", { status: 500 });

  if (sp.get("phase") === "price-adjustment") {
    const adjustmentId = sp.get("adjustmentId");
    const bearer = authorization?.startsWith("Bearer ") ? token : undefined;
    if ((!bearer && !key) || !adjustmentId) return new Response("Not found or unauthorized", { status: 403 });
    let data: PriceAdjustmentInvoice | null;
    try {
      const response = await fetch(`${convex}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "priceAdjustmentInvoice:priceAdjustmentInvoiceData", args: { bookingId: id, adjustmentId, token: bearer, key, expectedAccountId: expectedAccountId ?? undefined }, format: "json" }),
        cache: "no-store",
      });
      const body = await response.json();
      data = body?.status === "success" ? body.value : null;
    } catch { return new Response("upstream error", { status: 502 }); }
    if (!data) return new Response("Not found or unauthorized", { status: 403 });
    try {
      const pdf = await renderToBuffer(createElement(PriceAdjustmentDocument, { data }) as Parameters<typeof renderToBuffer>[0]);
      return new Response(new Uint8Array(pdf), { headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${data.number.replace(/[^a-z0-9_-]/gi, "")}.pdf"`,
        "Cache-Control": "private, no-store",
      } });
    } catch { return new Response("PDF rendering failed", { status: 502 }); }
  }

  if (sp.get("phase") === "addition") {
    const additionId = sp.get("additionId");
    const bearer = authorization?.startsWith("Bearer ") ? token : undefined;
    if ((!bearer && !key) || !additionId) return new Response("Not found or unauthorized", { status: 403 });
    let data: (RentalAdditionInvoice & { rentalReference?: string; supplierName?: string }) | null;
    try {
      const response = await fetch(`${convex}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "rentalAdditionState:supplementalInvoiceData", args: { bookingId: id, additionId, token: bearer, key }, format: "json" }),
        cache: "no-store",
      });
      const body = await response.json();
      data = body?.status === "success" ? body.value : null;
    } catch { return new Response("upstream error", { status: 502 }); }
    if (!data) return new Response("Not found or unauthorized", { status: 403 });
    try {
      const pdf = await renderToBuffer(createElement(AdditionInvoiceDocument, { data }) as Parameters<typeof renderToBuffer>[0]);
      return new Response(new Uint8Array(pdf), { headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${data.number.replace(/[^a-z0-9_-]/gi, "")}.pdf"`,
        "Cache-Control": "private, no-store",
      } });
    } catch { return new Response("PDF rendering failed", { status: 502 }); }
  }

  if (sp.get("phase") === "extension") {
    const extensionId = sp.get("extensionId");
    const bearer = authorization?.startsWith("Bearer ") ? token : undefined;
    if ((!bearer && !key) || !extensionId) return new Response("Not found or unauthorized", { status: 403 });
    let data: (RentalExtensionInvoice & { rentalReference?: string; supplierName?: string }) | null;
    try {
      const response = await fetch(`${convex}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "rentalExtensions:supplementalInvoiceData", args: { bookingId: id, extensionId, token: bearer, key }, format: "json" }),
        cache: "no-store",
      });
      const body = await response.json();
      data = body?.status === "success" ? body.value : null;
    } catch { return new Response("upstream error", { status: 502 }); }
    if (!data) return new Response("Not found or unauthorized", { status: 403 });
    try {
      const pdf = await renderToBuffer(createElement(ExtensionInvoiceDocument, { data }) as Parameters<typeof renderToBuffer>[0]);
      return new Response(new Uint8Array(pdf), { headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${data.number.replace(/[^a-z0-9_-]/gi, "")}.pdf"`,
        "Cache-Control": "private, no-store",
      } });
    } catch { return new Response("PDF rendering failed", { status: 502 }); }
  }

  if (phase === "delivery-adjustment" || phase === "delivery-receipt" || phase === "staff-delivery-receipt") {
    const receiptId = sp.get("receiptId");
    const customer = phase === "delivery-receipt";
    const staff = phase === "staff-delivery-receipt";
    const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
    const scopedSession = req.headers.get("x-dbc-admin-session");
    const scopedIdentity = staff && scopedSession !== null;
    const validScopedCredentials = /^[a-f0-9]{64}$/.test(scopedSession ?? "") &&
      !!bearer && bearer.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer);
    const credentials = staff ? { token: scopedIdentity ? scopedSession : bearer, expectedAccountId } : customer ? { token: bearer } : { key };
    const queryPath = staff ? "deliveryInvoice:staffDeliveryInvoiceData" : customer ? "deliveryInvoice:customerReceiptData" : "deliveryInvoice:deliveryInvoiceData";
    if (!receiptId || (staff && !expectedAccountId) || (scopedSession !== null && (!staff || !validScopedCredentials)) ||
        (staff || customer ? !bearer || req.headers.has("x-invoice-key") || sp.has("token") : !key)) {
      return new Response("Not found or unauthorized", { status: 403 });
    }
    let data: any;
    try {
      const response = await fetch(`${convex}/api/query`, { method: "POST", headers: { "content-type": "application/json", ...(scopedIdentity ? { Authorization: `Bearer ${bearer}` } : {}) }, body: JSON.stringify({ path: queryPath, args: { receiptId, bookingId: id, ...credentials }, format: "json" }), cache: "no-store" });
      const body = await response.json(); data = body?.status === "success" ? body.value : null;
    } catch { return new Response("upstream error", { status: 502 }); }
    if (!data) return new Response("Not found or unauthorized", { status: 403 });
    try {
      const pdf = await renderToBuffer(createElement(DeliveryAdjustmentDocument, { data }) as Parameters<typeof renderToBuffer>[0]);
      return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${String(data.documentNumber).replace(/[^a-z0-9_-]/gi, "")}.pdf"`, "Cache-Control": "private, no-store" } });
    } catch { return new Response("PDF rendering failed", { status: 502 }); }
  }

  if (["swap-adjustment", "active-exchange-adjustment", "active-exchange-downgrade"].includes(sp.get("phase") ?? "")) {
    const internalKey = req.headers.get("x-invoice-key");
    const receiptId = sp.get("receiptId");
    if (!internalKey || !receiptId) return new Response("Not found or unauthorized", { status: 403 });
    let adjustment: any = null;
    try {
      const r = await fetch(`${convex}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: sp.get("phase") === "active-exchange-downgrade" ? "activeExchangeDowngradeInvoice:adjustmentInvoiceData" : sp.get("phase") === "active-exchange-adjustment" ? "activeExchangeInvoice:adjustmentInvoiceData" : "invoiceAdjustments:swapAdjustmentInvoiceData",
          args: { receiptId, bookingId: id, key: internalKey },
          format: "json",
        }),
        cache: "no-store",
      });
      const j = await r.json();
      adjustment = j?.status === "success" ? j.value : null;
    } catch {
      return new Response("upstream error", { status: 502 });
    }
    if (!adjustment) return new Response("Not found or unauthorized", { status: 403 });
    try {
      const document = createElement(SwapAdjustmentDocument, { data: adjustment });
      const buf = await renderToBuffer(document as Parameters<typeof renderToBuffer>[0]);
      const safeNumber = String(adjustment.documentNumber).replace(/[^a-z0-9_-]/gi, "");
      return new Response(new Uint8Array(buf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${safeNumber}.pdf"`,
          "Cache-Control": "private, no-store",
        },
      });
    } catch {
      return new Response("PDF rendering failed", { status: 502 });
    }
  }

  let data: any = null;
  try {
    const r = await fetch(`${convex}/api/query`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: phase === "return" ? "bookings:returnStatementData" : "bookings:invoiceData", args: { bookingId: id, token, key, ...(expectedAccountId ? { expectedAccountId } : {}) }, format: "json" }),
      cache: "no-store",
    });
    const j = await r.json();
    data = j?.status === "success" ? j.value : null;
  } catch {
    return new Response("upstream error", { status: 502 });
  }
  if (!data) return new Response("Not found or unauthorized", { status: 403 });

  const isReturn = sp.get("phase") === "return";
  const isAssessment = sp.get("phase") === "assessment";
  const assessment = isAssessment ? (data.assessmentClaims ?? data.assessmentPayments)?.find((row: {id:string}) => row.id === sp.get("assessment")) : null;
  if (isAssessment && !assessment) return new Response("Assessment payment not found", { status: 404 });
  if (isReturn && !data.returnStatement) return new Response("Return statement not issued", { status: 404 });

  const document = isAssessment
    ? createElement(AssessmentStatementDocument, { data, assessment })
    : isReturn
    ? createElement(ReturnStatementDocument, { data: data.returnStatement })
    : createElement(InvoiceDocument, { data });
  const buf = await renderToBuffer(document as Parameters<typeof renderToBuffer>[0]);
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="DbCinema-${isAssessment ? "assessment" : isReturn ? "return" : "invoice"}-${id.slice(-8)}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}


/** Server-to-server draft rendering; the secret is checked by the same booking query as GET. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const key = req.headers.get("x-invoice-key");
  if (!key || req.nextUrl.searchParams.get("phase") !== "return-preview") return new Response("Unauthorized", { status: 403 });
  const convex = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convex) return new Response("Not configured", { status: 500 });
  let data: any;
  try {
    const response = await fetch(`${convex}/api/query`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: "bookings:invoiceData", args: { bookingId: id, key }, format: "json" }), cache: "no-store", signal: AbortSignal.timeout(20000) });
    const body = await response.json(); data = body.status === "success" ? body.value : null;
  } catch { return new Response("Upstream error", { status: 502 }); }
  if (!data) return new Response("Not found or unauthorized", { status: 403 });
  const body = await req.text();
  if (Buffer.byteLength(body) > 1_500_000) return new Response("Preview too large", { status: 413 });
  let input: any;
  try { input = JSON.parse(body); } catch { return new Response("Invalid preview", { status: 400 }); }
  const statement = input.statement ? {...input.statement,supplierName:"DB Cinema Rentals",supplierAddress:undefined} : null;
  if (typeof input.draft !== "boolean" || !statement || statement.number !== `DBC-R-${id.toUpperCase()}` || statement.customerEmail !== (data.email ?? "")) return new Response("Invalid rental preview", { status: 400 });
  if (!input.draft) {
    if (!data.returnStatement || JSON.stringify(statement) !== JSON.stringify(data.returnStatement)) return new Response("Issued statement does not match", { status: 409 });
  } else {
    if (JSON.stringify(statement.lineItems) !== JSON.stringify(data.lineItems) || statement.subtotal !== data.subtotal || statement.discount !== data.discount || statement.deliveryFee !== data.deliveryFee || statement.creditApplied !== data.creditApplied || statement.checkoutPaid !== data.total || statement.securityPaid !== data.depositAmount) return new Response("Booking particulars do not match", { status: 409 });
    if (![statement.securityRefunded, statement.damageTotal, statement.damageFromHold, statement.lateAssessed, statement.lateWaived, statement.actualReturnedAt, statement.issuedAt].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0) || statement.securityRefunded > data.depositAmount || statement.damageFromHold > statement.damageTotal || !Array.isArray(statement.inspection) || statement.inspection.length > 500 || !Array.isArray(statement.lateBreakdown)) return new Response("Invalid settlement amounts", { status: 400 });
  }
  try {
    const document = createElement(ReturnStatementDocument, { data: statement, draft: input.draft });
    const pdf = await renderToBuffer(document as Parameters<typeof renderToBuffer>[0]);
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="DbCinema-${input.draft ? "draft-" : ""}return-${id.slice(-8)}.pdf"`, "Cache-Control": "private, no-store" } });
  } catch { return new Response("PDF rendering failed", { status: 502 }); }
}
