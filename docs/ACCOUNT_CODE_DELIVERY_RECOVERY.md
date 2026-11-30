# Account-code delivery recovery

Account setup and reset codes are private. They must not be copied into customer conversations or admin triage. Each new challenge pins its outbound provider. A second request cannot supersede a challenge whose delivery may still be in progress.

For Gmail, a terminal provider receipt, an authenticated matching SENT record, or a terminal failure before dispatch can settle the attempt. An expired `claimed` lease is also safe to close as a pre-dispatch failure: the same transaction fences the old worker, and security attempts cannot be replayed. Mere challenge expiry does not prove that an in-flight or uncertain message was not sent.

An absent Gmail attempt, an unresolved Gmail dispatch, or an uncertain Resend send remains fenced. The existing Resend path records neither a provider receipt nor a stable provider-side idempotency identity when its response is lost. A timeout, an empty inbox, or a manual assertion is not evidence that no delayed send can occur. Do not clear these states or change providers to bypass the fence. Safe recovery needs an authoritative dispatch fence and provider-correlated outcome; absent that evidence the team must assist the renter through another already-authorized account-access route. The generic setup-page guidance points users to the team without confirming whether an account exists.

These safeguards and their focused tests are local. Live Gmail/Resend delivery and recovery have not been verified.
