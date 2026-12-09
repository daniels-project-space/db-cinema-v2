import { isCheckoutPhone } from "../../shared/checkoutPhone";
import { redactAccountBearerLinks } from "../../shared/redactAccountBearerLinks";

const phoneOrRentalValue = /(£[ \t]*\d+(?:,\d{3})*(?:\.\d{1,2})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b)|((?<!\w)(?:\+ ?)?\(?\d[\d(). \t-]{5,37}\d)(?!\w)/g;

export function redactAdminGafferModelText(text: string) {
  return redactAccountBearerLinks(text)
    .replace(/https?:\/\/[^\s<>"']+/gi, "[link removed]")
    .replace(/(?:mailto:)?[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/gi, "[email removed]")
    .replace(phoneOrRentalValue, (match, rentalValue: string | undefined, phone: string | undefined) =>
      rentalValue || !isCheckoutPhone(phone) ? match : "[number removed]");
}
