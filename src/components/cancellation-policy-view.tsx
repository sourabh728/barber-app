import { StyleSheet, Text, View } from "react-native";

const cancellationRates = [
  { timing: "3 hours or more before", penalty: "5%" },
  { timing: "2 to under 3 hours before", penalty: "7%" },
  { timing: "1 to under 2 hours before", penalty: "10%" },
  { timing: "Under 1 hour before", penalty: "15%" },
  { timing: "After slot starts, before it ends", penalty: "50%" },
];

export function CancellationPolicyView() {
  return (
    <View style={styles.container}>
      <Text style={styles.intro}>Penalty on the paid advance</Text>
      <View style={styles.table} role="table" accessibilityLabel="Cancellation penalties">
        <View style={[styles.row, styles.header]} role="row">
          <Text style={[styles.timing, styles.headerText]} role="columnheader">When you cancel</Text>
          <Text style={styles.headerText} role="columnheader">Penalty</Text>
        </View>
        {cancellationRates.map((rate) => (
          <View
            key={rate.penalty}
            style={styles.row}
            role="row"
            accessible
            accessibilityLabel={`${rate.timing}: ${rate.penalty} penalty`}
          >
            <Text style={styles.timing} role="cell">{rate.timing}</Text>
            <Text style={styles.penalty} role="cell">{rate.penalty}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.note}>
        The 50% rate applies only if the service has not started.
      </Text>
      <Text style={styles.note}>• Unpaid requests have no penalty.</Text>
      <Text style={styles.note}>• Payment fees are non-refundable.</Text>
      <Text style={styles.note}>
        • The penalty is split equally between the shop and Trimshim. Any
        indivisible paise goes to Trimshim.
      </Text>
      <Text style={styles.note}>
        • Refunds are processed manually within 5–7 working days.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: "stretch" },
  intro: {
    color: "#334155",
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 8,
  },
  table: {
    borderWidth: 1,
    borderColor: "#B8D7CA",
    borderRadius: 10,
    overflow: "hidden",
    marginBottom: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#B8D7CA",
  },
  header: { backgroundColor: "#E3F2EB" },
  headerText: { color: "#0B5A47", fontSize: 13, fontWeight: "700" },
  timing: { flex: 1, color: "#334155", fontSize: 13, lineHeight: 18 },
  penalty: { color: "#0B5A47", fontSize: 13, fontWeight: "700" },
  note: { color: "#334155", fontSize: 13, lineHeight: 18, marginBottom: 4 },
});
