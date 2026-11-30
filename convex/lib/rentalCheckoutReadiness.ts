import { RENTAL_DRAFT_RELEASE_READY } from "../../shared/rentalAgreementRelease";
import { swapAuthorityAvailable } from "./rentalSwapAuthority";

export function rentalCheckoutReady(acceptingOrders: boolean): boolean {
  return process.env.RENTAL_CHECKOUT_ENABLED === "true" && acceptingOrders && RENTAL_DRAFT_RELEASE_READY && swapAuthorityAvailable();
}
