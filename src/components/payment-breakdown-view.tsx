import { StyleSheet, Text, View } from "react-native";

import {
  formatPaise,
  GATEWAY_FEE_GST_PERCENT,
  GATEWAY_FEE_PERCENT,
  PLATFORM_FEE_PERCENT,
  type PaymentBreakdown,
} from "@/services/payment-breakdown";

type PaymentBreakdownViewProps = {
  breakdown: PaymentBreakdown;
  tone?: "light" | "dark";
};

/** Itemised online payment: advance, platform fee, gateway fee and total. */
export function PaymentBreakdownView({
  breakdown,
  tone = "light",
}: PaymentBreakdownViewProps) {
  const palette = tone === "dark" ? dark : light;
  const advanceLabel =
    breakdown.advancePercent >= 100
      ? "Full amount online (under ₹100)"
      : `${breakdown.advancePercent}% advance`;

  const lines: { label: string; value: string }[] = [
    { label: "Booking total", value: formatPaise(breakdown.totalPaise) },
    { label: advanceLabel, value: formatPaise(breakdown.advancePaise) },
    {
      label: `Platform fee (${PLATFORM_FEE_PERCENT}%)`,
      value: formatPaise(breakdown.platformFeePaise),
    },
    {
      label: `Payment gateway fee (${GATEWAY_FEE_PERCENT}% + ${GATEWAY_FEE_GST_PERCENT}% GST)`,
      value: formatPaise(breakdown.gatewayFeePaise),
    },
  ];

  return (
    <View style={[styles.wrap, { borderColor: palette.border }]}>
      {lines.map((line) => (
        <View key={line.label} style={styles.row}>
          <Text style={[styles.label, { color: palette.muted }]}>
            {line.label}
          </Text>
          <Text style={[styles.value, { color: palette.text }]}>
            {line.value}
          </Text>
        </View>
      ))}
      <View style={[styles.divider, { backgroundColor: palette.border }]} />
      <View style={styles.row}>
        <Text style={[styles.totalLabel, { color: palette.text }]}>
          Total to pay now
        </Text>
        <Text style={[styles.totalValue, { color: palette.accent }]}>
          {formatPaise(breakdown.payablePaise)}
        </Text>
      </View>
      {breakdown.balanceAtShopPaise > 0 ? (
        <Text style={[styles.note, { color: palette.muted }]}>
          Remaining {formatPaise(breakdown.balanceAtShopPaise)} is paid at the
          shop after your service.
        </Text>
      ) : null}
    </View>
  );
}

const light = {
  text: "#0F172A",
  muted: "#334155",
  border: "#94A3B8",
  accent: "#0B5A47",
};

const dark = {
  text: "#F8FAFC",
  muted: "#CBD5E1",
  border: "#334155",
  accent: "#86EFAC",
};

const styles = StyleSheet.create({
  wrap: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  label: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  value: {
    fontSize: 13,
    fontWeight: "700",
  },
  divider: {
    height: 1,
    marginVertical: 4,
  },
  totalLabel: {
    flex: 1,
    fontSize: 15,
    fontWeight: "800",
  },
  totalValue: {
    fontSize: 18,
    fontWeight: "800",
  },
  note: {
    fontSize: 12,
    fontWeight: "600",
    marginTop: 2,
  },
});
