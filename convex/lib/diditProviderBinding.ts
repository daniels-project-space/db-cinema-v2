export type DiditProviderBinding =
  | {kind:"booking";bookingId:string;sessionId:string;email:string|null}
  | {kind:"proposal";shadowId:string;sessionId:string;email:string;attemptId:string;workflowId:string}
  | {kind:"later_handover";claimId:string;sessionId:string;email:string;attemptId:string;workflowId:string};

export function matchesDiditProviderBinding(report:any,binding:DiditProviderBinding):boolean {
  if(!report||report.session_id!==binding.sessionId||report.session_kind!=="user"||
      (binding.email!==null&&(typeof binding.email!=="string"||typeof report.contact_details?.email!=="string"||report.contact_details.email.trim().toLowerCase()!==binding.email.trim().toLowerCase())))return false;
  if(binding.kind==="booking")return report.vendor_data===`dbc-booking-${binding.bookingId}`;
  const vendor = binding.kind === "proposal" ? `dbc-proposal-${binding.shadowId}` : `dbc-later-${binding.claimId}`;
  return report.vendor_data===vendor&&report.workflow_id===binding.workflowId&&
    report.metadata?.dbc_creation_attempt===binding.attemptId;
}
