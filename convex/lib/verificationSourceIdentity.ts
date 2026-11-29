export function reuseSourceSessionMatches(booking:any,source:any):boolean {
  if (!booking || !source || typeof source.diditSessionId!=="string" || !source.diditSessionId) return false;
  return booking.verificationReusedSourceSessionId===source.diditSessionId ||
    !booking.verificationReusedSourceSessionId && !source.diditLaterHandoverSourceId;
}
