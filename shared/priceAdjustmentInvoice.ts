export type PriceAdjustmentInvoiceSummary = {
  adjustmentId: string;
  number: string;
  issuedAt: number;
  amountPence: number;
};

export type PriceAdjustmentInvoice = Omit<PriceAdjustmentInvoiceSummary, "adjustmentId"> & {
  originalInvoiceNumber: string;
  currency: "GBP";
  customerName?: string;
  description?: string;
};

export function priceAdjustmentInvoiceNumber(adjustmentId: string) {
  return `DBC-PA-${adjustmentId}`;
}
