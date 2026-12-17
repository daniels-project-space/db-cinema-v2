import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { RentalExtensionInvoice } from "../../../shared/rentalExtensionInvoice";

const styles = StyleSheet.create({
  page: { padding: 48, fontFamily: "Helvetica", fontSize: 10, color: "#242321" },
  brand: { fontFamily: "Helvetica-Bold", fontSize: 17, marginBottom: 22 },
  heading: { fontFamily: "Helvetica-Bold", fontSize: 21, color: "#8a592e", marginBottom: 14 },
  meta: { lineHeight: 1.55, marginBottom: 22 },
  sectionTitle: { fontFamily: "Helvetica-Bold", fontSize: 12, marginBottom: 8, marginTop: 16 },
  tableHead: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#d8d1c8", paddingBottom: 6, color: "#67615a", fontFamily: "Helvetica-Bold" },
  row: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#e8e4de", paddingVertical: 9, lineHeight: 1.4 },
  item: { width: "40%", paddingRight: 8 }, date: { width: "32%", paddingRight: 8 }, qty: { width: "10%", textAlign: "right", paddingRight: 8 }, amount: { width: "18%", textAlign: "right" },
  totals: { marginTop: 14, marginLeft: "35%" }, totalRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 5 },
  totalLabel: { color: "#625e58" }, grandTotal: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderColor: "#b59a79", marginTop: 6, paddingTop: 9, fontFamily: "Helvetica-Bold", fontSize: 12 },
  paidBox: { marginTop: 22, padding: 12, borderWidth: 1, borderColor: "#e1dbd4", borderRadius: 5 }, paidRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  note: { marginTop: 8, color: "#625e58", lineHeight: 1.45 }, footnote: { marginTop: 26, fontSize: 8, color: "#77716a" },
});

const gbp = (pence: number) => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (at: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(at);

export function ExtensionInvoiceDocument({ data }: { data: RentalExtensionInvoice & { rentalReference?: string; supplierName?: string } }) {
  const holdLabel = data.securityAuthorizationStatus === "held" ? "The saved-card security authorisation is held." :
    data.securityAuthorizationStatus === "scheduled" ? "The saved-card security authorisation is scheduled." :
    data.securityAuthorizationStatus === "not_required" ? "No separate card authorisation is required." :
    `Recorded security authorisation status: ${data.securityAuthorizationStatus}.`;
  return <Document title={`Extension invoice ${data.number}`}>
    <Page size="A4" style={styles.page}>
      <Text style={styles.brand}>DB CINEMA RENTALS LTD</Text>
      <Text style={styles.heading}>Rental extension invoice</Text>
      <View style={styles.meta}>
        <Text>Invoice {data.number}</Text>
        {data.originalInvoiceNumber && <Text>Original invoice {data.originalInvoiceNumber}</Text>}
        {data.rentalReference && <Text>Rental {data.rentalReference}</Text>}
        <Text>Issued {date(data.issuedAt)}</Text>
        {data.customerName && <Text>Billed to {data.customerName}</Text>}
        {data.customerEmail && <Text>{data.customerEmail}</Text>}
        {data.billingAddress && <Text>{data.billingAddress}</Text>}
      </View>
      <Text style={styles.sectionTitle}>Extension charges</Text>
      <View style={styles.tableHead}><Text style={styles.item}>Item or charge</Text><Text style={styles.date}>Rental dates</Text><Text style={styles.qty}>Qty</Text><Text style={styles.amount}>Amount</Text></View>
      {data.lines.map((line, index) => <View style={styles.row} key={`${line.title}-${index}`}>
        <Text style={styles.item}>{line.title}</Text>
        <Text style={styles.date}>{date(line.start)} – {date(line.end)}</Text>
        <Text style={styles.qty}>{line.qty}</Text>
        <Text style={styles.amount}>{gbp(line.amountPence)}</Text>
      </View>)}
      <View style={styles.totals}>
        <View style={styles.grandTotal}><Text>Total due</Text><Text>{gbp(data.totalDuePence)}</Text></View>
      </View>
      <View style={styles.paidBox}>
        <View style={styles.paidRow}><Text>Paid by card</Text><Text>{gbp(data.cardPaidPence)}</Text></View>
        <View style={styles.paidRow}><Text>Account credit applied</Text><Text>{gbp(data.accountCreditAppliedPence)}</Text></View>
        <Text style={styles.note}>Card payment and account credit together settle the extension. Account credit is not a new cash payment.</Text>
        {data.securityAuthorizationPence > 0 && <>
          <View style={styles.paidRow}><Text>Separate security amount · not in this invoice</Text><Text>{gbp(data.securityAuthorizationPence)}</Text></View>
          <Text style={styles.note}>{holdLabel} This amount is separate from the extension total.</Text>
        </>}
      </View>
      <Text style={styles.footnote}>DB Cinema Rentals Ltd is not VAT registered. No VAT is charged.</Text>
    </Page>
  </Document>;
}
