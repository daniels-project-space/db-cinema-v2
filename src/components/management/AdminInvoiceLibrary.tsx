"use client";
import {Component, Fragment, type ReactNode} from "react";
import {usePaginatedQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {InvoiceLibrary, RENTAL_INVOICE_PAGE_SIZE} from "./InvoiceLibrary";
type InvoiceScope = {token:string;accountId?:string};

class InvoiceListBoundary extends Component<{children:ReactNode},{failed:boolean;attempt:number}> {
  state={failed:false,attempt:0};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(this.state.failed)return <section aria-label="Rental invoices" className="rounded-2xl border border-amber-200/20 bg-amber-200/[.05] p-4" data-testid="admin-invoice-list-error">
      <p role="status" className="text-sm text-amber-100">Couldn’t load the invoice list.</p>
      <button type="button" className="mt-2 min-h-11 rounded-lg border border-amber-200/30 px-3 text-xs text-amber-100" onClick={()=>this.setState(state=>({failed:false,attempt:state.attempt+1}))}>Retry invoice list</button>
    </section>;
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

export function AdminInvoiceLibrary(props:InvoiceScope){
  return <InvoiceListBoundary key={JSON.stringify([props.token,props.accountId])}><InvoicePages {...props}/></InvoiceListBoundary>;
}

function InvoicePages({token,accountId}:InvoiceScope){
  const pages=usePaginatedQuery(api.bookings.adminInvoicePage,{token,accountId:accountId as any},{initialNumItems:RENTAL_INVOICE_PAGE_SIZE});
  return <InvoiceLibrary key={`${token}:${accountId??"all"}`} token={token} admin compact={!!accountId} rentals={pages.status==="LoadingFirstPage"?undefined:pages.results} hasMore={pages.status==="CanLoadMore"} loadingMore={pages.status==="LoadingMore"} onLoadMore={()=>pages.loadMore(RENTAL_INVOICE_PAGE_SIZE)}/>;
}
