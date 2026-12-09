import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { PriceAdjustmentInvoice } from "../../../shared/priceAdjustmentInvoice";

const styles = StyleSheet.create({
  page: { padding: 48, fontFamily: "Helvetica", fontSize: 11, color: "#22211e" },
  brand: { fontFamily: "Helvetica-Bold", fontSize: 17, marginBottom: 28 },
  heading: { fontFamily: "Helvetica-Bold", fontSize: 22, color: "#8a592e", marginBottom: 15 },
  details: { lineHeight: 1.55, marginBottom: 24 },
  charge: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 12, borderTopWidth: 1, borderBottomWidth: 1, borderColor: "#e1dbd4", fontFamily: "Helvetica-Bold" },
  note: { marginTop: 16 },
  footnote: { marginTop: 22, fontSize: 9, color: "#65615a" },
});

export function PriceAdjustmentDocument({ data }: { data: PriceAdjustmentInvoice }) {
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(data.issuedAt);
  return (
    <Document title={`Supplementary rental invoice ${data.number}`}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.brand}>DB CINEMA RENTALS LTD</Text>
        <Text style={styles.heading}>Supplementary rental invoice</Text>
        <View style={styles.details}>
          <Text>Invoice {data.number}</Text>
          <Text>Original invoice {data.originalInvoiceNumber}</Text>
          <Text>Paid {date}</Text>
          {data.customerName && <Text>Billed to {data.customerName}</Text>}
        </View>
        <View style={styles.charge}>
          <Text>Additional rental payment</Text>
          <Text>£{(data.amountPence / 100).toFixed(2)}</Text>
        </View>
        {data.description && <Text style={styles.note}>{data.description}</Text>}
        <Text style={styles.footnote}>DB Cinema Rentals Ltd is not VAT registered. No VAT is charged.</Text>
      </Page>
    </Document>
  );
}
