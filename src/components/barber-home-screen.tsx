import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Modal,
    Platform,
    Pressable,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    TextStyle,
    TouchableOpacity,
    Vibration,
    View,
    ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NewBookingRequestCard } from "@/components/new-booking-request-card";
import { HomeQrButton } from "@/components/home-qr-button";
import { AccountDetailsForm } from "@/components/account-details-form";
import { ShopBasicsForm } from "@/components/shop-basics-form";
import { SuggestBookingSlotModal } from "@/components/suggest-booking-slot-modal";
import { WalkInBookingDialog } from "@/components/walk-in-booking-dialog";
import { useSession } from "@/context/session-provider";
import { fetchCurrentUser, type CurrentUserResponse } from "@/services/auth-api";
import {
    fetchMyPendingShopAppointments,
    fetchMyShopAppointments,
    getAppointmentErrorMessage,
    updateMyShopAppointment,
    type AppointmentStatus,
    type ShopAppointment,
} from "@/services/shop-appointments-api";
import {
    fetchMyShopSchedule,
    getScheduleErrorMessage,
    type ShopSchedule,
} from "@/services/shop-schedule-api";
import {
    fetchMyShopSetupProgress,
    getSetupProgressErrorMessage,
    type ShopSetupProgress,
} from "@/services/shop-setup-api";
import {
    fetchMyShopStaff,
    type ShopStaff,
} from "@/services/shop-staff-api";
import { showAppAlert } from "@/utils/app-alert";
import { AppAlertHost } from "@/components/app-alert-host";
import { accountSetupMessage, barberSetupPercent } from "@/utils/account-setup";

const SLOT_BLOCK_MINUTES = 45;

type SlotBlock =
  | {
      kind: "lunch";
      startTime: string;
      endTime: string;
    }
  | {
      kind: "slot";
      startTime: string;
      endTime: string;
      status: "available" | "booked" | "pending" | "walkin";
      appointment: ShopAppointment | null;
      bookedStaffIds: string[];
      totalBarbers: number;
    };

function toDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseDateKey(dateKey: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function toMinutes(time24: string) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time24);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function fromMinutes(total: number) {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function formatTime12h(time24: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(time24);
  if (!match) return time24;
  let hour = Number(match[1]);
  const minute = match[2];
  const suffix = hour >= 12 ? "pm" : "am";
  hour = hour % 12;
  if (hour === 0) hour = 12;
  return `${hour}:${minute} ${suffix}`;
}

function formatTodayHeading(dateKey: string) {
  const date = parseDateKey(dateKey);
  const monthDay = date.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
  });
  return `Today: ${monthDay}`;
}

function customerShortName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Customer";
  if (parts.length === 1) return parts[0];
  const lastInitial = parts[parts.length - 1]?.[0]?.toUpperCase() ?? "";
  return `${parts[0]} ${lastInitial}.`;
}

function barberFirstName(name: string | undefined | null) {
  const trimmed = name?.trim();
  if (!trimmed) return "Barber";
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

function intervalsOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
) {
  return startA < endB && startB < endA;
}

function isActiveAppointment(appointment: ShopAppointment) {
  return (
    appointment.status !== "CANCELLED" && appointment.status !== "REJECTED"
  );
}

function findOverlappingAppointment(
  appointments: ShopAppointment[],
  startTime: string,
  endTime: string,
  excludeId?: string,
  staffId?: string | null,
) {
  return (
    appointments.find(
      (item) =>
        item.id !== excludeId &&
        isActiveAppointment(item) &&
        (staffId == null || item.staffId === staffId) &&
        intervalsOverlap(startTime, endTime, item.startTime, item.endTime),
    ) ?? null
  );
}

function buildDaySlotBlocks(
  schedule: ShopSchedule,
  dateKey: string,
  appointments: ShopAppointment[],
  activeStaff: ShopStaff[],
): SlotBlock[] {
  const open = toMinutes(schedule.openTime);
  const close = toMinutes(schedule.closeTime);
  const lunchStart = toMinutes(schedule.lunchStart);
  const lunchEnd = toMinutes(schedule.lunchEnd);
  if (open === null || close === null) return [];

  const blocks: SlotBlock[] = [];
  let lunchInserted = false;
  const now = new Date();
  const isToday = dateKey === toDateKey(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const activeBarbers = activeStaff.filter(
    (staff) => staff.status === "ACTIVE" || staff.status === "AWAY",
  );

  for (
    let start = open;
    start + SLOT_BLOCK_MINUTES <= close;
    start += SLOT_BLOCK_MINUTES
  ) {
    const end = start + SLOT_BLOCK_MINUTES;
    const startTime = fromMinutes(start);
    const endTime = fromMinutes(end);

    if (
      !lunchInserted &&
      lunchStart !== null &&
      lunchEnd !== null &&
      start >= lunchStart
    ) {
      blocks.push({
        kind: "lunch",
        startTime: schedule.lunchStart,
        endTime: schedule.lunchEnd,
      });
      lunchInserted = true;
    }

    if (
      lunchStart !== null &&
      lunchEnd !== null &&
      start < lunchEnd &&
      end > lunchStart
    ) {
      continue;
    }

    if (isToday && end <= nowMinutes) {
      continue;
    }

    const overlapping = appointments.filter(
      (item) =>
        isActiveAppointment(item) &&
        intervalsOverlap(startTime, endTime, item.startTime, item.endTime),
    );
    const bookedStaffIds = [...new Set(
      overlapping
        .map((item) => item.staffId)
        .filter((staffId): staffId is string => Boolean(staffId)),
    )];
    const appointment = overlapping[0] ?? null;

    let status: "available" | "booked" | "pending" | "walkin" = "available";
    if (appointment) {
      if (appointment.status === "PENDING") {
        status = "pending";
      } else if (appointment.isWalkIn) {
        status = "walkin";
      } else {
        status = "booked";
      }
    }

    blocks.push({
      kind: "slot",
      startTime,
      endTime,
      status,
      appointment,
      bookedStaffIds,
      totalBarbers: activeBarbers.length,
    });
  }

  if (
    !lunchInserted &&
    lunchStart !== null &&
    lunchEnd !== null &&
    lunchEnd > open &&
    lunchStart < close
  ) {
    blocks.push({
      kind: "lunch",
      startTime: schedule.lunchStart,
      endTime: schedule.lunchEnd,
    });
  }

  return blocks;
}

export function BarberHomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user } = useSession();
  const todayKey = useMemo(() => toDateKey(new Date()), []);

  const [schedule, setSchedule] = useState<ShopSchedule | null>(null);
  const [appointments, setAppointments] = useState<ShopAppointment[]>([]);
  const [pendingAll, setPendingAll] = useState<ShopAppointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);

  const [suggestTarget, setSuggestTarget] = useState<ShopAppointment | null>(
    null,
  );
  const [walkInSlot, setWalkInSlot] = useState<{
    startTime: string;
    endTime: string;
    occupiedStaffIds: string[];
  } | null>(null);
  const [setupProgress, setSetupProgress] = useState<ShopSetupProgress | null>(
    null,
  );
  const [shopMissing, setShopMissing] = useState(false);
  const [profile, setProfile] = useState<CurrentUserResponse | null>(null);
  const [setupError, setSetupError] = useState("");
  const [accountExpanded, setAccountExpanded] = useState(false);
  const [shopExpanded, setShopExpanded] = useState(false);
  const [acceptTarget, setAcceptTarget] = useState<ShopAppointment | null>(
    null,
  );
  const [assignStaffId, setAssignStaffId] = useState<string | null>(null);
  const [activeStaff, setActiveStaff] = useState<ShopStaff[]>([]);

  const loadDashboard = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    setSetupError("");

    try {
      const currentProfile = await fetchCurrentUser();
      setProfile(currentProfile);
      if (!currentProfile.shop) {
        setSetupProgress(null);
        setShopMissing(true);
        return;
      }
      setShopMissing(false);
      const [scheduleData, upcoming, pending, setupResult, staffList] = await Promise.all([
        fetchMyShopSchedule(),
        fetchMyShopAppointments({ date: todayKey, tab: "upcoming" }),
        fetchMyPendingShopAppointments(),
        fetchMyShopSetupProgress().then(
          (setup) => ({ setup, error: "" }),
          (setupFetchError: unknown) => ({
            setup: null,
            error: getSetupProgressErrorMessage(setupFetchError),
          }),
        ),
        fetchMyShopStaff(),
      ]);
      setSchedule(scheduleData);
      setAppointments(upcoming);
      setPendingAll(pending);
      setSetupProgress(setupResult.setup);
      setSetupError(setupResult.error);
      setActiveStaff(
        staffList.filter(
          (member) => member.status === "ACTIVE" || member.status === "AWAY",
        ),
      );
    } catch (err) {
      setError(
        getScheduleErrorMessage(err) || getAppointmentErrorMessage(err),
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [todayKey]);

  const pollPending = useCallback(async () => {
    if (shopMissing) return;
    try {
      const pending = await fetchMyPendingShopAppointments();
      setPendingAll(pending);
    } catch {
      // Keep last known list; next poll retries.
    }
  }, [shopMissing]);

  useFocusEffect(
    useCallback(() => {
      void loadDashboard();
      const interval = setInterval(() => {
        void pollPending();
      }, 5000);
      return () => clearInterval(interval);
    }, [loadDashboard, pollPending]),
  );

  const pendingRequests = useMemo(
    () =>
      [...pendingAll].sort((a, b) => {
        const byDate = a.date.localeCompare(b.date);
        if (byDate !== 0) return byDate;
        return a.startTime.localeCompare(b.startTime);
      }),
    [pendingAll],
  );

  const slotBlocks = useMemo(() => {
    if (!schedule) return [];
    return buildDaySlotBlocks(schedule, todayKey, appointments, activeStaff);
  }, [activeStaff, appointments, schedule, todayKey]);

  const patchStatus = async (
    appointment: ShopAppointment,
    status: AppointmentStatus,
    staffId?: string | null,
  ) => {
    setActionId(appointment.id);
    setError(null);
    try {
      await updateMyShopAppointment(appointment.id, {
        status,
        ...(staffId !== undefined ? { staffId } : {}),
      });
      setAcceptTarget(null);
      setAssignStaffId(null);
      await loadDashboard(true);
    } catch (err) {
      showAppAlert("Could not update", getAppointmentErrorMessage(err));
    } finally {
      setActionId(null);
    }
  };

  const openAccept = async (appointment: ShopAppointment) => {
    if (appointment.staffId) {
      void patchStatus(appointment, "CONFIRMED");
      return;
    }

    try {
      const staffList = await fetchMyShopStaff();
      const active = staffList.filter(
        (item) => item.status === "ACTIVE" || item.status === "AWAY",
      );
      setActiveStaff(active);
      if (active.length === 0) {
        showAppAlert(
          "Add staff first",
          "This booking has no barber assigned. Add active staff, then accept.",
        );
        return;
      }
      setAssignStaffId(active.length === 1 ? active[0].id : null);
      setAcceptTarget(appointment);
    } catch (err) {
      showAppAlert("Could not load staff", getAppointmentErrorMessage(err));
    }
  };

  const confirmAcceptAssign = () => {
    if (!acceptTarget) return;
    if (!assignStaffId) {
      showAppAlert("Select barber", "Choose who will take this booking.");
      return;
    }
    void patchStatus(acceptTarget, "CONFIRMED", assignStaffId);
  };

  const confirmDecline = (appointment: ShopAppointment) => {
    showAppAlert(
      "Decline request",
      `Decline ${appointment.customerName}'s booking request?`,
      [
        { text: "Keep", style: "cancel" },
        {
          text: "Decline",
          style: "destructive",
          onPress: () => {
            void patchStatus(appointment, "REJECTED");
          },
        },
      ],
    );
  };

  const renderSlotBlock = (block: SlotBlock, index: number) => {
    if (block.kind === "lunch") {
      return (
        <View key={`lunch-${index}`} style={styles.lunchBlock}>
          <Text style={styles.lunchText}>
            {formatTime12h(block.startTime)} – {formatTime12h(block.endTime)}{" "}
            LUNCH TIME
          </Text>
        </View>
      );
    }

    const labelTime = `${formatTime12h(block.startTime)} – ${formatTime12h(block.endTime)}`;
    const availableBarbers = block.totalBarbers - block.bookedStaffIds.length;
    const canLongPress = block.totalBarbers > 0 && availableBarbers > 0;
    let subtitle = block.totalBarbers > 0 && block.bookedStaffIds.length > 0
      ? `${Math.min(block.bookedStaffIds.length, block.totalBarbers)}/${block.totalBarbers} barbers booked`
      : "Available";
    let slotStyle: ViewStyle = styles.slotAvailable;
    let textStyle: TextStyle = styles.slotTextAvailable;

    if (block.status === "booked" && block.appointment) {
      subtitle = block.totalBarbers > 0
        ? `${Math.min(block.bookedStaffIds.length, block.totalBarbers)}/${block.totalBarbers} barbers booked · ${customerShortName(block.appointment.customerName)}`
        : `Booked – ${customerShortName(block.appointment.customerName)}`;
      slotStyle = styles.slotBooked;
      textStyle = styles.slotTextBooked;
    } else if (block.status === "pending" && block.appointment) {
      subtitle = `Request – ${customerShortName(block.appointment.customerName)}`;
      slotStyle = styles.slotPending;
      textStyle = styles.slotTextPending;
    } else if (block.status === "walkin" && block.appointment) {
      subtitle = `Book Slot (${barberFirstName(user?.name)})`;
      slotStyle = styles.slotWalkIn;
      textStyle = styles.slotTextWalkIn;
    }

    if (block.totalBarbers > 0 && block.bookedStaffIds.length >= block.totalBarbers) {
      subtitle = "All barbers booked";
    }

    return (
      <Pressable
        key={`${block.startTime}-${index}`}
        style={[styles.slotBlock, slotStyle]}
        disabled={false}
        delayLongPress={500}
        onPress={() => {
          if (block.appointment && !canLongPress) {
            router.push("/barber/appointments");
          }
        }}
        onLongPress={() => {
          if (!canLongPress) return;
          if (Platform.OS !== "web") {
            Vibration.vibrate([0, 30, 40, 30]);
          }
          setWalkInSlot({
            startTime: block.startTime,
            endTime: block.endTime,
            occupiedStaffIds: block.bookedStaffIds,
          });
        }}
      >
        <Text style={[styles.slotTime, textStyle]}>{labelTime}</Text>
        <Text style={[styles.slotSubtitle, textStyle]} numberOfLines={2}>
          {subtitle}
          {canLongPress ? " · hold 0.5s" : ""}
        </Text>
      </Pressable>
    );
  };

  const shopPercent = shopMissing ? 0 : setupProgress?.percent;
  const setupPercent =
    profile && shopPercent !== undefined
      ? barberSetupPercent(profile, shopPercent)
      : null;
  const accountMessage = profile ? accountSetupMessage(profile) : null;
  const shopItems = shopMissing
    ? [
        { key: "basics", label: "Shop basic details", hint: "Name, address, city, state, pincode, phone", complete: false, href: "" },
        { key: "staff", label: "Add staff", hint: "At least one active barber", complete: false, href: "" },
        { key: "services", label: "Add services", hint: "At least one service with price", complete: false, href: "" },
        { key: "schedule", label: "Schedule & holidays", hint: "Hours set, plus shop photo or holidays", complete: false, href: "" },
        { key: "payout", label: "Payment method", hint: "Add UPI details and complete admin review", complete: false, href: "" },
      ]
    : setupProgress?.items ?? [];
  const setupCard = profile && setupPercent !== 100 ? (
    <View style={styles.setupCard}>
      <View style={styles.setupHeader}>
        <Text style={styles.setupTitle}>Profile setup</Text>
        {setupPercent !== null ? (
          <Text style={styles.setupPercent}>{setupPercent}%</Text>
        ) : null}
      </View>
      {setupPercent !== null ? (
        <View style={styles.setupTrack}>
          <View style={[styles.setupFill, { width: `${setupPercent}%` }]} />
        </View>
      ) : null}
      <Text style={styles.setupHint}>
        Complete the red items below to reach 100%.
      </Text>
      <TouchableOpacity
        style={[
          styles.setupItem,
          accountMessage ? styles.setupItemTodo : styles.setupItemDone,
        ]}
        onPress={() => setAccountExpanded((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: accountExpanded }}
      >
        <Ionicons
          name={accountMessage ? "alert-circle" : "checkmark-circle"}
          size={18}
          color={accountMessage ? "#DC2626" : "#16A34A"}
        />
        <View style={styles.setupItemCopy}>
          <Text style={[styles.setupItemLabel, accountMessage && styles.setupItemLabelTodo]}>
            Basic account details
          </Text>
          <Text style={styles.setupItemHint}>
            {accountMessage ?? "Your account details are complete."}
          </Text>
        </View>
        <Ionicons
          name={accountExpanded ? "chevron-up" : "chevron-down"}
          size={16}
          color="#94A3B8"
        />
      </TouchableOpacity>
      {accountExpanded ? (
        <AccountDetailsForm profile={profile} onSaved={setProfile} light />
      ) : null}
      {shopItems.map((item) => (
        <View key={item.key}>
          <TouchableOpacity
            style={[styles.setupItem, item.complete ? styles.setupItemDone : styles.setupItemTodo]}
            onPress={() => {
              if (item.key === "basics") {
                setShopExpanded((value) => !value);
              } else if (shopMissing) {
                showAppAlert("Shop setup", "Add your shop basic details first.");
              } else {
                router.push(item.href as never);
              }
            }}
            accessibilityRole="button"
            {...(item.key === "basics" ? { accessibilityState: { expanded: shopExpanded } } : {})}
          >
            <Ionicons
              name={item.complete ? "checkmark-circle" : "alert-circle"}
              size={18}
              color={item.complete ? "#16A34A" : "#DC2626"}
            />
            <View style={styles.setupItemCopy}>
              <Text style={[styles.setupItemLabel, !item.complete && styles.setupItemLabelTodo]}>
                {item.label}
              </Text>
              <Text style={styles.setupItemHint}>{item.hint}</Text>
            </View>
            <Ionicons
              name={item.key === "basics" && shopExpanded ? "chevron-up" : "chevron-forward"}
              size={16}
              color="#94A3B8"
            />
          </TouchableOpacity>
          {item.key === "basics" && shopExpanded ? (
            <ShopBasicsForm
              profile={profile}
              onSaved={async () => {
                setShopExpanded(false);
                await loadDashboard(true);
              }}
            />
          ) : null}
        </View>
      ))}
    </View>
  ) : null;

  if (loading && !profile) {
    return (
      <View style={[styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator color="#0B5A47" size="large" />
      </View>
    );
  }

  if (shopMissing) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <View style={styles.headerRow}>
            <View style={styles.headerTitle}>
              <Text style={styles.welcome}>Welcome, {barberFirstName(user?.name)}</Text>
              <Text style={styles.pageTitle}>Home</Text>
            </View>
            <HomeQrButton role="BARBER" color="#0B5A47" shopMissing onSetupShop={() => setShopExpanded(true)} />
          </View>
          <View style={styles.titleRule} />
          {error ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{error}</Text>
              <TouchableOpacity onPress={() => void loadDashboard()}>
                <Text style={styles.errorRetry}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : null}
          {setupCard}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadDashboard(true)}
            tintColor="#0B5A47"
          />
        }
      >
        <View style={styles.headerRow}>
          <View style={styles.headerTitle}>
            <Text style={styles.welcome}>
              Welcome, {barberFirstName(user?.name)}
            </Text>
            <Text style={styles.pageTitle}>Home</Text>
          </View>
          <HomeQrButton role="BARBER" color="#0B5A47" shopMissing={shopMissing} onSetupShop={() => setShopExpanded(true)} />
        </View>
        <View style={styles.titleRule} />
        {setupCard}
        {setupError ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>Could not load profile progress: {setupError}</Text>
            <TouchableOpacity onPress={() => void loadDashboard()}>
              <Text style={styles.errorRetry}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity onPress={() => void loadDashboard()}>
              <Text style={styles.errorRetry}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        <View style={styles.incomingSection}>
          <Text style={styles.incomingSectionTitle}>Incoming Requests</Text>

          {pendingRequests.length === 0 ? (
            <View style={styles.incomingEmptyCard}>
              <Text style={styles.incomingEmpty}>No pending requests.</Text>
            </View>
          ) : (
            pendingRequests.map((appointment) => (
              <NewBookingRequestCard
                key={appointment.id}
                appointment={appointment}
                busy={actionId === appointment.id}
                onAccept={() => void openAccept(appointment)}
                onReject={() => confirmDecline(appointment)}
                onSuggestSlot={() => setSuggestTarget(appointment)}
              />
            ))
          )}
        </View>

        <View style={styles.slotSectionHeader}>
          <Text style={styles.slotDate}>{formatTodayHeading(todayKey)}</Text>
          <Text style={styles.slotStatusLabel}>Slot Status</Text>
        </View>
        <Text style={styles.walkInHint}>
          Long-press an Available slot (0.5 seconds) to add a walk-in booking.
        </Text>

        {!schedule ? (
          <Text style={styles.incomingEmpty}>
            Complete shop setup to see today&apos;s schedule.
          </Text>
        ) : slotBlocks.length === 0 ? (
          <Text style={styles.incomingEmpty}>
            No slots to show for today. Check your shop hours.
          </Text>
        ) : (
          <View style={styles.slotGrid}>
            {slotBlocks.map((block, index) => {
              if (block.kind === "lunch") {
                return (
                  <View key={`lunch-${index}`} style={styles.lunchWrap}>
                    {renderSlotBlock(block, index)}
                  </View>
                );
              }
              return renderSlotBlock(block, index);
            })}
          </View>
        )}

        <TouchableOpacity
          style={styles.manageLink}
          onPress={() => router.push("/barber/appointments")}
        >
          <Text style={styles.manageLinkText}>Open full appointments</Text>
          <Ionicons name="chevron-forward" size={18} color="#0B5A47" />
        </TouchableOpacity>
      </ScrollView>

      <SuggestBookingSlotModal
        appointment={suggestTarget}
        onClose={() => setSuggestTarget(null)}
        onSuggested={() => {
          setSuggestTarget(null);
          void loadDashboard(true);
        }}
      />

      <Modal
        visible={Boolean(acceptTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setAcceptTarget(null);
          setAssignStaffId(null);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            setAcceptTarget(null);
            setAssignStaffId(null);
          }}
        >
          <Pressable
            style={[styles.modalSheet, { paddingBottom: insets.bottom + 16 }]}
            onPress={(event) => event.stopPropagation()}
          >
            <View style={styles.modalHandle} />
            <Text style={styles.modalTitle}>Assign barber & accept</Text>
            <Text style={styles.modalHint}>
              This customer chose Any available. Pick who will take{" "}
              {acceptTarget
                ? customerShortName(acceptTarget.customerName)
                : "this"}{" "}
              at{" "}
              {acceptTarget
                ? formatTime12h(acceptTarget.startTime)
                : ""}
              .
            </Text>
            <View style={styles.assignChipRow}>
              {activeStaff.map((member) => {
                const selected = assignStaffId === member.id;
                return (
                  <TouchableOpacity
                    key={member.id}
                    style={[
                      styles.assignChip,
                      selected ? styles.assignChipSelected : null,
                    ]}
                    onPress={() => setAssignStaffId(member.id)}
                  >
                    <Text
                      style={[
                        styles.assignChipText,
                        selected ? styles.assignChipTextSelected : null,
                      ]}
                    >
                      {member.name.split(/\s+/)[0]}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <TouchableOpacity
              style={styles.acceptConfirmButton}
              onPress={confirmAcceptAssign}
            >
              <Text style={styles.acceptConfirmText}>Accept booking</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
        {acceptTarget ? <AppAlertHost priority={1} /> : null}
      </Modal>

      <WalkInBookingDialog
        visible={Boolean(walkInSlot)}
        date={todayKey}
        startTime={walkInSlot?.startTime ?? "09:00"}
        endTime={walkInSlot?.endTime ?? "09:45"}
        occupiedStaffIds={walkInSlot?.occupiedStaffIds ?? []}
        onClose={() => setWalkInSlot(null)}
        onCreated={() => {
          void loadDashboard(true);
          showAppAlert("Walk-in booked", "The slot is marked as booked.", undefined, "success");
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F5F5F5",
  },

  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F5F5F5",
  },

  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 32,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  headerTitle: {
    flex: 1,
  },

  welcome: {
    marginTop: 12,
    fontSize: 16,
    color: "#64748B",
    fontWeight: "500",
  },

  pageTitle: {
    fontSize: 28,
    fontWeight: "800",
    color: "#0F172A",
    marginTop: 4,
  },

  titleRule: {
    height: 1,
    backgroundColor: "#CBD5E1",
    marginTop: 10,
    marginBottom: 18,
  },

  setupCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#FECACA",
    padding: 14,
    marginBottom: 16,
  },

  setupHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },

  setupTitle: {
    fontWeight: "800",
    fontSize: 16,
    color: "#991B1B",
  },

  setupPercent: {
    fontWeight: "800",
    fontSize: 18,
    color: "#DC2626",
  },

  setupTrack: {
    height: 8,
    borderRadius: 999,
    backgroundColor: "#FEE2E2",
    overflow: "hidden",
    marginBottom: 8,
  },

  setupFill: {
    height: "100%",
    backgroundColor: "#DC2626",
  },

  setupHint: {
    color: "#7F1D1D",
    fontSize: 12,
    marginBottom: 10,
  },

  setupItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
  },

  setupItemDone: {
    backgroundColor: "#F0FDF4",
  },

  setupItemTodo: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
  },

  setupItemCopy: { flex: 1 },

  setupItemLabel: {
    fontWeight: "700",
    color: "#166534",
    fontSize: 13,
  },

  setupItemLabelTodo: {
    color: "#991B1B",
  },

  setupItemHint: {
    color: "#64748B",
    fontSize: 11,
    marginTop: 2,
  },

  assignChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 14,
  },

  assignChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: "#F8FAFC",
  },

  assignChipSelected: {
    backgroundColor: "#0B5A47",
    borderColor: "#0B5A47",
  },

  assignChipText: {
    fontWeight: "700",
    color: "#334155",
  },

  assignChipTextSelected: {
    color: "#FFFFFF",
  },

  acceptConfirmButton: {
    backgroundColor: "#16A34A",
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },

  acceptConfirmText: {
    color: "#FFFFFF",
    fontWeight: "800",
  },

  errorBanner: {
    backgroundColor: "#FEF2F2",
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
    gap: 6,
  },

  errorText: {
    color: "#B91C1C",
    fontSize: 14,
  },

  errorRetry: {
    color: "#0B5A47",
    fontWeight: "700",
  },

  incomingSection: {
    marginBottom: 22,
    gap: 10,
  },

  incomingSectionTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#0F172A",
  },

  incomingEmptyCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },

  incomingEmpty: {
    padding: 16,
    color: "#64748B",
    fontSize: 14,
  },

  buttonDisabled: {
    opacity: 0.6,
  },

  slotSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    marginBottom: 12,
  },

  slotDate: {
    fontSize: 16,
    fontWeight: "700",
    color: "#0F172A",
  },

  slotStatusLabel: {
    fontSize: 14,
    fontWeight: "700",
    color: "#64748B",
  },

  walkInHint: {
    marginTop: -4,
    marginBottom: 10,
    color: "#64748B",
    fontSize: 12,
  },

  slotGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },

  lunchWrap: {
    width: "100%",
  },

  lunchBlock: {
    width: "100%",
    borderRadius: 14,
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: "#38BDF8",
    backgroundColor: "#E0F2FE",
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: "center",
  },

  lunchText: {
    color: "#0369A1",
    fontWeight: "800",
    fontSize: 13,
    textAlign: "center",
  },

  slotBlock: {
    width: "48%",
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 10,
    minHeight: 72,
    justifyContent: "center",
  },

  slotAvailable: {
    backgroundColor: "#E2E8F0",
    borderWidth: 1,
    borderColor: "#CBD5E1",
  },

  slotBooked: {
    backgroundColor: "#0B5A47",
  },

  slotPending: {
    backgroundColor: "#991B1B",
  },

  slotWalkIn: {
    backgroundColor: "#7F1D1D",
  },

  slotTime: {
    fontWeight: "800",
    fontSize: 12,
    marginBottom: 4,
  },

  slotSubtitle: {
    fontWeight: "600",
    fontSize: 11,
    lineHeight: 15,
  },

  slotTextAvailable: {
    color: "#475569",
  },

  slotTextBooked: {
    color: "#FFFFFF",
  },

  slotTextPending: {
    color: "#FFFFFF",
  },

  slotTextWalkIn: {
    color: "#FFFFFF",
  },

  manageLink: {
    marginTop: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },

  manageLinkText: {
    color: "#0B5A47",
    fontWeight: "700",
    fontSize: 15,
  },

  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(15, 23, 42, 0.45)",
  },

  modalSheet: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 10,
    maxHeight: "70%",
  },

  modalHandle: {
    alignSelf: "center",
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: "#CBD5E1",
    marginBottom: 14,
  },

  modalTitle: {
    fontSize: 20,
    fontWeight: "800",
    color: "#0F172A",
  },

  modalHint: {
    marginTop: 6,
    marginBottom: 12,
    color: "#64748B",
    fontSize: 14,
    lineHeight: 20,
  },

});
