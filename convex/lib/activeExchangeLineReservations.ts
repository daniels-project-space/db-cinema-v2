export function planActiveExchangeLineReservations(mapping:any,booking:any,proposal:any,reservations:any[],provisional:any[]) {
  if(!Array.isArray(mapping.lineWindows)||mapping.lineWindows.length!==booking.lineItems.length||!Number.isSafeInteger(proposal.lineIndex)||proposal.lineIndex<0||proposal.lineIndex>=booking.lineItems.length)throw Error("Exchange line reservations need review.");
  const matched=new Set<string>(),changed:string[]=[],untouched:string[]=[];
  const binding=(itemId:string)=>mapping.unitBindings.find((row:any)=>row.itemId===itemId)?.inventoryUnitId;
  for(const [index,line] of mapping.lineWindows.entries()){
    const booked=booking.lineItems[index];
    if(line.lineIndex!==index||line.oldLineInstanceId!==booked.lineInstanceId||!Array.isArray(line.oldItems)||!line.oldItems.length)throw Error("Exchange line reservations need review.");
    for(const item of line.oldItems){
      if(!binding(item.itemId))throw Error("Exchange line reservations need review.");
      const matches=reservations.filter(row=>row.source==="site"&&["active","confirmed"].includes(row.status)&&!row.externalRef&&row.lineInstanceId===line.oldLineInstanceId&&String(row.listingId)===String(booked.listingId)&&String(row.inventoryUnitId)===String(binding(item.itemId))&&row.start===item.start&&row.end===item.returnAt+3600000&&row.qty===item.quantity&&row.endExclusive===true&&row.turnaroundBufferMinutes===60);
      if(matches.length!==1||matched.has(String(matches[0]._id)))throw Error("Exchange line reservations need review.");
      const id=String(matches[0]._id);matched.add(id);(index===proposal.lineIndex?changed:untouched).push(id);
    }
  }
  const live=reservations.filter(row=>row.source==="site"&&["active","confirmed"].includes(row.status)&&!row.externalRef);
  if(live.length!==matched.size||!changed.length||provisional.some(row=>!row||row.bookingId!==booking._id||row.externalRef!==`active-exchange:${proposal._id}`))throw Error("Exchange line reservations need review.");
  return {changed,untouched};
}

export function assertExchangeStockConservation(before:any[],after:any[]) {
  for(const row of [...before,...after])if(!row.inventoryUnitId||!Number.isSafeInteger(row.start)||!Number.isSafeInteger(row.end)||row.end<=row.start||!Number.isSafeInteger(row.qty)||row.qty<1)throw Error("Exchange stock conservation needs review.");
  for(const unit of new Set([...before,...after].map(row=>String(row.inventoryUnitId)))){
    const relevant=[...before,...after].filter(row=>String(row.inventoryUnitId)===unit);
    const boundaries=[...new Set<number>(relevant.flatMap(row=>[row.start,row.end]))].sort((left,right)=>left-right);
    for(const at of boundaries.slice(0,-1)){
      const quantity=(rows:any[])=>rows.filter(row=>String(row.inventoryUnitId)===unit&&row.start<=at&&row.end>at).reduce((sum,row)=>sum+row.qty,0);
      const held=quantity(before),replacement=quantity(after);
      if(!Number.isSafeInteger(held)||!Number.isSafeInteger(replacement)||replacement>held)throw Error("Exchange stock conservation needs review.");
    }
  }
}
