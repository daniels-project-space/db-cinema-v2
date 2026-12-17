import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";

const styles = StyleSheet.create({
  page: { padding: 48, fontFamily: "Helvetica", fontSize: 11, color: "#1a1a1a" },
  brand: { fontSize: 19, fontFamily: "Helvetica-Bold", marginBottom: 25 },
  title: { fontSize: 17, fontFamily: "Helvetica-Bold", color: "#a76d32", marginBottom: 12 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10, borderBottom: "1 solid #ddd" },
  section: { marginTop: 20 }, muted: { color: "#666", fontSize: 9, marginTop: 8 },
});
const money = (pence: number) => `£${(pence / 100).toFixed(2)}`;

export function DeliveryAdjustmentDocument({ data }: { data: any }) {
  const serviceLabel = data.deliveryLegs === "one_way" ? "One-way delivery"
    : data.deliveryLegs === "collection_only" ? "Return collection" : "Delivery and collection";
  return <Document title={`Delivery supplementary invoice ${data.documentNumber}`}><Page size="A4" style={styles.page}>
    <Text style={styles.brand}>DB CINEMA RENTALS LTD</Text>
    <Text style={styles.title}>DELIVERY SUPPLEMENTARY INVOICE</Text>
    <Text>Document: {data.documentNumber}</Text>
    {data.originalInvoiceNumber ? <Text>Original invoice: {data.originalInvoiceNumber}</Text> : <Text>Rental reference: {data.bookingId}</Text>}
    <Text>Issued: {new Date(data.issuedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London" })}</Text>
    {data.customerName ? <Text style={styles.section}>Billed to: {data.customerName}</Text> : null}
    <View style={styles.section}>
      <View style={styles.line}><Text>{serviceLabel}</Text><Text>{money(data.amountPence)}</Text></View>
      <View style={styles.line}><Text>Paid by card</Text><Text>{money(data.cardPaidPence)}</Text></View>
      <View style={styles.line}><Text>Account credit applied</Text><Text>{money(data.creditAppliedPence)}</Text></View>
    </View>
    <Text style={styles.muted}>This document records the delivery addition. DB Cinema Rentals Ltd is not VAT registered.</Text>
  </Page></Document>;
}
