export function stripeApprovalLink(candidate: unknown, id: unknown): string | undefined {
 if(typeof candidate!=="string"||typeof id!=="string"||!/^apreq_[A-Za-z0-9]+$/.test(id))return undefined;
 const match=candidate.match(/^https:\/\/dashboard\.stripe\.com\/(?:acct_[A-Za-z0-9]+\/)?settings\/approvals\/requests\/(apreq_[A-Za-z0-9]+)(?:[?#].*)?$/);
 return match?.[1]===id?candidate.split(/[?#]/)[0]:undefined;
}
