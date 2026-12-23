"use node";

import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { fetchInvoicePdf } from "./lib/fetchInvoicePdf";
import { sendRentalContextEmail } from "./lib/rentalContextEmail";
import { rentalEmail } from "../shared/rentalEmail";

export const send = action({
  args: {
    token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings"),
    expectedEmail: v.string(), requestId: v.string(), confirmed: v.boolean(),
  },
  handler: async (ctx, args) => {
    if (!args.confirmed || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(args.requestId))
      throw Error("Confirm the invoice and recipient before sending.");
    const scope = { token: args.token, accountId: args.accountId, bookingId: args.bookingId };
    const invoice = await ctx.runMutation(internal.adminGafferInvoiceState.authorize, { ...scope, expectedEmail: args.expectedEmail });
    const secret = process.env.INVOICE_SECRET;
    if (!secret) throw Error("Invoice rendering is unavailable.");
    const app = process.env.APP_URL ?? "https://dbcinemarentals.com";
    const pdf = await fetchInvoicePdf(`${app}/api/invoice/${args.bookingId}`, secret);
    if (pdf.length < 5 || pdf.length > 10_000_000 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-")
      throw Error("The invoice PDF could not be prepared.");
    const result = await sendRentalContextEmail(ctx, args.bookingId, `rental-invoice:admin-resend-${args.bookingId}-${args.requestId}`, {
      to: invoice.email, subject: `DB Cinema rental invoice · ${invoice.number}`,
      html: rentalEmail({ title: "Your rental invoice", preview: "Your issued rental invoice is attached.",
        url: `${app}/account#invoices`, button: "View invoices", body: "<p>Your requested invoice is attached as a PDF.</p>" }),
      attachments: [{ filename: `${invoice.number}.pdf`, content: pdf.toString("base64"), contentType: "application/pdf" }],
    }, args.accountId, undefined, async () => {
      try {
        const current = await ctx.runMutation(internal.adminGafferInvoiceState.authorize, { ...scope, expectedEmail: invoice.email });
        return current.number === invoice.number;
      } catch {
        return false;
      }
    });
    return { sent: result.sent, state: result.state };
  },
});
