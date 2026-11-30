export async function verificationDocumentMetadataMatches(ctx:any,archive:any,document:any):Promise<boolean>{
  if(document.archiveId!==archive._id || document.bookingId!==archive.bookingId || document.sessionId!==archive.sessionId || document.accountId!==archive.accountId || !Number.isSafeInteger(document.size) || document.size<=0 || !/^[a-f0-9]{64}$/.test(document.sha256) || !["image/jpeg","image/png","image/webp","application/pdf"].includes(document.contentType))return false;
  const encodedHash=btoa(String.fromCharCode(...document.sha256.match(/../g).map((byte:string)=>parseInt(byte,16))));
  const metadata=await ctx.db.system.get(document.storageId);
  return !!metadata && metadata.size===document.size && (metadata.sha256===document.sha256 || metadata.sha256===encodedHash) && metadata.contentType===document.contentType;
}
