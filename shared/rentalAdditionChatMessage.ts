export function equipmentAdditionId(message: {
  sender?: string;
  meta?: { kind?: unknown; additionId?: unknown; additionPaymentActionId?: unknown };
}): string | null {
  if (message.sender !== "system") return null;
  const meta = message.meta;
  const id = meta?.kind === "equipment_enquiry_quote" ? meta.additionId :
    meta?.kind === "paylink" ? meta.additionPaymentActionId : undefined;
  return typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? id : null;
}
