export function assertSameAdditionRequest(prior: any, request: any) {
  const identityKnown = prior.requestIdentityVersion === 1
    ? typeof prior.requestedComplimentary === "boolean"
    : prior.requestIdentityVersion === undefined && prior.complimentary === false;
  if (!identityKnown || prior.bookingId !== request.bookingId || prior.listingId !== request.listingId || prior.qty !== request.qty ||
      prior.enquiryMessageId !== request.enquiryMessageId ||
      prior.reason !== request.reason.trim().slice(0, 400) ||
      (prior.requestIdentityVersion === 1 ? request.start !== prior.requestStart : request.start !== prior.start) ||
      (prior.requestIdentityVersion === 1 ? request.end !== prior.requestEnd : request.end !== prior.end) ||
      !!request.complimentary !== (prior.requestIdentityVersion === 1 ? prior.requestedComplimentary : false)) {
    throw Error("This saved item request has different details. Check the existing proposal and rental chat before making a new request.");
  }
  if (request.expectedQuote && prior.reviewQuote !== request.expectedQuote) throw Error("Addition request has changed.");
}
