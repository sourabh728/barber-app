import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  fetchMyPaymentHistory,
  getPaymentHistoryError,
  type ShopPaymentHistory,
} from "@/services/shop-payment-history-api";

const columns = [
  { title: "Customer", width: 140 },
  { title: "Service", width: 140 },
  { title: "Barber share", width: 130 },
  { title: "Settlement", width: 145 },
  { title: "Booked at (IST)", width: 165 },
  { title: "Booking status", width: 135 },
  { title: "Slot date & time", width: 170 },
];

const statusLabels = {
  SETTLED: "Settled",
  UNSETTLED: "Unsettled",
  ROUTE_PROCESSED: "Route processed",
  REVIEW: "Needs review",
  NOT_DUE: "Not due",
};

function amount(paise: number | null) {
  return paise === null
    ? "Not recorded"
    : `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function BarberPaymentHistoryScreen() {
  const router = useRouter();
  const [page, setPage] = useState(0);
  const [history, setHistory] = useState<ShopPaymentHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  const loadHistory = useCallback(async () => {
    const request = ++requestId.current;
    setLoading(true);
    setError("");
    setHistory(null);
    try {
      const result = await fetchMyPaymentHistory(page);
      if (request === requestId.current) setHistory(result);
    } catch (failure) {
      if (request === requestId.current) setError(getPaymentHistoryError(failure));
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [page]);

  useFocusEffect(useCallback(() => {
    void loadHistory();
    return () => { requestId.current++; };
  }, [loadHistory]));

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <TouchableOpacity onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={styles.back}>
          <Ionicons name="arrow-back" size={22} color="#0F172A" />
        </TouchableOpacity>
        <Text style={styles.title}>Payment history</Text>
        <Text style={styles.help}>
          Successful online bookings only; walk-ins are excluded. The barber share is the original advance for regular bookings and is not necessarily the amount currently owed. Cancellation shares are shown when recorded. Refunds and transfers may require review.
        </Text>
        {loading ? <ActivityIndicator color="#0B5A47" style={styles.loader} /> : error ? (
          <View style={styles.notice}>
            <Text accessibilityRole="alert" style={styles.error}>{error}</Text>
            <TouchableOpacity onPress={() => void loadHistory()} accessibilityRole="button">
              <Text style={styles.link}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : history ? (
          <>
            {history.bookings.length ? (
              <>
                <Text style={styles.hint}>Swipe sideways to see all booking details.</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator>
                  <View style={styles.table}>
                    <View style={[styles.row, styles.headerRow]}>
                      {columns.map((column) => <Text key={column.title} style={[styles.headerCell, { width: column.width }]}>{column.title}</Text>)}
                    </View>
                    {history.bookings.map((booking) => (
                      <View key={booking.id} style={styles.row}>
                        <Text style={[styles.cell, { width: columns[0].width }]}>{booking.customerName}</Text>
                        <Text style={[styles.cell, { width: columns[1].width }]}>{booking.serviceName}</Text>
                        <Text style={[styles.cell, { width: columns[2].width }]}>{amount(booking.amountPaise)}</Text>
                        <Text style={[styles.cell, styles.status, { width: columns[3].width }, booking.settlementStatus === "SETTLED" && styles.settled]}>{statusLabels[booking.settlementStatus]}</Text>
                        <Text style={[styles.cell, { width: columns[4].width }]}>{new Date(booking.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}</Text>
                        <Text style={[styles.cell, { width: columns[5].width }]}>{booking.status.replaceAll("_", " ")}</Text>
                        <Text style={[styles.cell, { width: columns[6].width }]}>{booking.date.slice(0, 10)}{"\n"}{booking.startTime} – {booking.endTime}</Text>
                      </View>
                    ))}
                  </View>
                </ScrollView>
              </>
            ) : <Text style={styles.notice}>No online payments on this page.</Text>}
            <View style={styles.pagination}>
              <TouchableOpacity disabled={page === 0} onPress={() => setPage(page - 1)} accessibilityRole="button" accessibilityState={{ disabled: page === 0 }} style={[styles.pageButton, page === 0 && styles.disabled]}>
                <Text style={styles.pageText}>Previous</Text>
              </TouchableOpacity>
              <Text style={styles.pageText}>Page {page + 1}</Text>
              <TouchableOpacity disabled={!history.hasMore} onPress={() => setPage(page + 1)} accessibilityRole="button" accessibilityState={{ disabled: !history.hasMore }} style={[styles.pageButton, !history.hasMore && styles.disabled]}>
                <Text style={styles.pageText}>Next</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F5F8F6" },
  content: { padding: 20, gap: 14, paddingBottom: 36 },
  back: { alignSelf: "flex-start", padding: 8 },
  title: { fontSize: 24, fontWeight: "800", color: "#0F172A" },
  help: { color: "#52645C", lineHeight: 20 },
  hint: { color: "#52645C", fontSize: 13 },
  loader: { marginVertical: 30 },
  notice: { paddingVertical: 18, color: "#52645C", gap: 10 },
  error: { color: "#B91C1C" },
  link: { color: "#0B5A47", fontWeight: "700" },
  table: { borderWidth: 1, borderColor: "#D8E3DD", borderRadius: 10, overflow: "hidden", backgroundColor: "#fff" },
  row: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#E5EDE8" },
  headerRow: { backgroundColor: "#E8F2ED" },
  headerCell: { padding: 12, color: "#163D30", fontWeight: "700" },
  cell: { padding: 12, color: "#334155", lineHeight: 20 },
  status: { fontWeight: "700" },
  settled: { color: "#0B7A43" },
  pagination: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  pageButton: { backgroundColor: "#E3EEE8", borderRadius: 8, padding: 10 },
  disabled: { opacity: 0.4 },
  pageText: { color: "#244B3D", fontWeight: "600" },
});
