export type AdminGafferProfileField = "name" | "phone" | "address";
export type AdminGafferProfileSnapshot = Record<AdminGafferProfileField, string | null>;
export type AdminGafferProfileDraft = {
  field: AdminGafferProfileField;
  value: string;
  expected: AdminGafferProfileSnapshot;
};

export function validAdminGafferProfileDraft(value: unknown): value is AdminGafferProfileDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as AdminGafferProfileDraft;
  const validField = (field: unknown) => field === "name" || field === "phone" || field === "address";
  return validField(draft.field) && typeof draft.value === "string" && draft.value.length <= 300 &&
    !!draft.expected && ["name", "phone", "address"].every(field => {
      const current = draft.expected[field as AdminGafferProfileField];
      return current === null || typeof current === "string" && current.length <= 1000;
    });
}

// Explicit field and value only. A reason is collected in the confirmation form.
export function parseAdminGafferProfileEdit(question: string): { field: AdminGafferProfileField; value: string } | null {
  const match = /^(?:please\s+)?(?:update|edit|change|correct)\s+(?:(?:this|the)\s+(?:customer|renter|account)(?:'s)?\s+|(?:the\s+)?(?:account\s+|profile\s+)?)(name|phone(?:\s+number)?|(?:billing\s+)?address)\s*(?::|\s+to\s+)\s*([^\r\n]{1,300})$/i.exec(question);
  if (!match) return null;
  const label = match[1].toLowerCase();
  const field = label.startsWith("phone") ? "phone" : label.includes("address") ? "address" : "name";
  const value = match[2].trim().replace(/\s+/g, " ");
  if (!value || /[\u0000-\u001f\u007f]/.test(value) || field === "name" && value.length > 120 ||
      field === "phone" && (value.length > 40 || !/^[+0-9(). -]+$/.test(value) || !/\d/.test(value))) return null;
  return { field, value };
}
