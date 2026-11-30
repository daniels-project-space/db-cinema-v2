export function activeExchangeAdjustmentDocumentIdentity(proposalId:string,cardChargePence:number) {
  if(!/^[a-z0-9_-]+$/i.test(proposalId)||!Number.isSafeInteger(cardChargePence)||cardChargePence<=0)throw Error("The active exchange invoice identity is invalid.");
  return {documentType:"supplementary_invoice" as const,documentNumber:`DBC-AX-SI-${proposalId}`};
}
