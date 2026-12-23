import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { KeyboardAwareScrollView, KeyboardAvoidingView } from "react-native-keyboard-controller";
import { SafeAreaView } from "react-native-safe-area-context";
import { showAppAlert } from "@/utils/app-alert";

import {
  createMyShopStaff,
  deleteMyShopStaff,
  fetchMyShopStaff,
  getStaffErrorMessage,
  updateMyShopStaff,
  type ShopStaff,
  type StaffStatus,
} from "@/services/shop-staff-api";
import {
  phoneValidationError,
  sanitizePhoneInput,
} from "@/utils/phone";

type StaffFormState = {
  name: string;
  title: string;
  phone: string;
  status: StaffStatus;
  leaveReturnDate: string;
  awayUntilDate: string;
  awayUntilTime: string;
};

function todayDateKey() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultAwayTime() {
  const now = new Date();
  now.setHours(now.getHours() + 2, 0, 0, 0);
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

const emptyForm: StaffFormState = {
  name: "",
  title: "",
  phone: "",
  status: "ACTIVE",
  leaveReturnDate: "",
  awayUntilDate: todayDateKey(),
  awayUntilTime: defaultAwayTime(),
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function initialsFromName(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

function formatLeaveBack(dateKey: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatAwayBack(awayUntil: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)/.exec(
    awayUntil,
  );
  if (!match) return awayUntil.replace("T", " ");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const date = new Date(year, month - 1, day, hour, minute);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formFromStaff(staff: ShopStaff): StaffFormState {
  const awayMatch = staff.awayUntil
    ? /^(\d{4}-\d{2}-\d{2})T(([01]\d|2[0-3]):[0-5]\d)/.exec(staff.awayUntil)
    : null;
  return {
    name: staff.name,
    title: staff.title,
    phone: staff.phone,
    status: staff.status,
    leaveReturnDate: staff.leaveReturnDate ?? "",
    awayUntilDate: awayMatch?.[1] ?? todayDateKey(),
    awayUntilTime: awayMatch?.[2] ?? defaultAwayTime(),
  };
}

function staffStatusLabel(member: ShopStaff) {
  if (member.status === "AWAY" && member.awayUntil) {
    return `Away (Back ${formatAwayBack(member.awayUntil)})`;
  }
  if (member.status === "ON_LEAVE") {
    return `On Leave (Back ${
      member.leaveReturnDate
        ? formatLeaveBack(member.leaveReturnDate)
        : "TBD"
    })`;
  }
  return "Active Today";
}

export default function BarberStaffScreen() {
  const router = useRouter();

  const [staff, setStaff] = useState<ShopStaff[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [formError, setFormError] = useState("");

  const [modalVisible, setModalVisible] = useState(false);
  const [editingStaff, setEditingStaff] = useState<ShopStaff | null>(null);
  const [form, setForm] = useState<StaffFormState>(emptyForm);

  const setField = useCallback(
    <K extends keyof StaffFormState>(key: K, value: StaffFormState[K]) => {
      setForm((prev) => ({ ...prev, [key]: value }));
      setFormError("");
    },
    [],
  );

  const loadStaff = useCallback(async () => {
    setErrorMessage("");
    setIsLoading(true);

    try {
      const list = await fetchMyShopStaff();
      setStaff(list);
    } catch (error) {
      setErrorMessage(getStaffErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadOnMount() {
      setErrorMessage("");

      try {
        const list = await fetchMyShopStaff();
        if (!cancelled) {
          setStaff(list);
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(getStaffErrorMessage(error));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    }

    void loadOnMount();

    return () => {
      cancelled = true;
    };
  }, []);

  const openCreate = () => {
    setEditingStaff(null);
    setForm(emptyForm);
    setFormError("");
    setModalVisible(true);
  };

  const openEdit = (member: ShopStaff) => {
    setEditingStaff(member);
    setForm(formFromStaff(member));
    setFormError("");
    setModalVisible(true);
  };

  const closeModal = () => {
    if (isSaving) return;
    setModalVisible(false);
    setEditingStaff(null);
    setForm(emptyForm);
    setFormError("");
  };

  const handleSave = async () => {
    const name = form.name.trim();
    const title = form.title.trim();
    const phone = sanitizePhoneInput(form.phone);
    const leaveReturnDate = form.leaveReturnDate.trim();

    if (!name) {
      setFormError("Name is required.");
      return;
    }
    if (!title) {
      setFormError("Role / title is required.");
      return;
    }
    const phoneError = phoneValidationError(phone, { required: true });
    if (phoneError) {
      setFormError(phoneError);
      return;
    }
    if (form.status === "ON_LEAVE") {
      if (!leaveReturnDate) {
        setFormError("Return date is required when on leave.");
        return;
      }
      if (!DATE_RE.test(leaveReturnDate)) {
        setFormError("Return date must be YYYY-MM-DD.");
        return;
      }
    }

    const awayUntilDate = form.awayUntilDate.trim();
    const awayUntilTime = form.awayUntilTime.trim();
    let awayUntil: string | undefined;
    if (form.status === "AWAY") {
      if (!DATE_RE.test(awayUntilDate)) {
        setFormError("Away return date must be YYYY-MM-DD.");
        return;
      }
      if (!TIME_RE.test(awayUntilTime)) {
        setFormError("Away return time must be HH:mm (24h).");
        return;
      }
      awayUntil = `${awayUntilDate}T${awayUntilTime}`;
    }

    setIsSaving(true);
    setFormError("");

    const payload = {
      name,
      title,
      phone,
      status: form.status,
      ...(form.status === "ON_LEAVE" ? { leaveReturnDate } : {}),
      ...(form.status === "AWAY" && awayUntil ? { awayUntil } : {}),
    };

    try {
      if (editingStaff) {
        const updated = await updateMyShopStaff(editingStaff.id, {
          ...payload,
          leaveReturnDate:
            form.status === "ON_LEAVE" ? leaveReturnDate : undefined,
          awayUntil: form.status === "AWAY" ? awayUntil : undefined,
        });
        setStaff((prev) =>
          prev
            .map((item) => (item.id === updated.id ? updated : item))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      } else {
        const created = await createMyShopStaff(payload);
        setStaff((prev) =>
          [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
        );
      }
      setModalVisible(false);
      setEditingStaff(null);
      setForm(emptyForm);
    } catch (error) {
      setFormError(getStaffErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const confirmDelete = (member: ShopStaff) => {
    showAppAlert(
      "Delete staff member",
      `Remove ${member.name} from your shop staff?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void handleDelete(member.id);
          },
        },
      ],
    );
  };

  const handleDelete = async (staffId: string) => {
    setErrorMessage("");
    try {
      await deleteMyShopStaff(staffId);
      setStaff((prev) => prev.filter((item) => item.id !== staffId));
    } catch (error) {
      setErrorMessage(getStaffErrorMessage(error));
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <LinearGradient
          colors={["#14141F", "#0C0C14"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.card}
        >
          <View style={styles.headerRow}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.push("/(tabs)/profile")}
              accessibilityRole="button"
              accessibilityLabel="Back to profile"
            >
              <Ionicons name="arrow-back" size={20} color="#fff" />
            </TouchableOpacity>
            <Text style={styles.heading}>Manage Staff</Text>
            <View style={styles.headerSpacer} />
          </View>

          <TouchableOpacity
            style={styles.addButton}
            onPress={openCreate}
            accessibilityRole="button"
            accessibilityLabel="Add new staff member"
          >
            <Ionicons name="add" size={20} color="#111" />
            <Text style={styles.addButtonText}>ADD NEW STAFF MEMBER</Text>
          </TouchableOpacity>

          <Text style={styles.sectionTitle}>
            Current Staff ({staff.length})
          </Text>

          {isLoading ? (
            <ActivityIndicator color="#F97316" style={styles.loader} />
          ) : errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMessage}</Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => {
                  void loadStaff();
                }}
              >
                <Text style={styles.retryButtonText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : staff.length === 0 ? (
            <Text style={styles.emptyText}>
              No staff members yet. Add your first team member above.
            </Text>
          ) : (
            staff.map((member) => (
              <View key={member.id} style={styles.staffRow}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>
                    {initialsFromName(member.name)}
                  </Text>
                </View>

                <View style={styles.staffInfo}>
                  <Text style={styles.staffName}>{member.name}</Text>
                  <Text style={styles.staffTitle}>{member.title}</Text>
                  <Text style={styles.staffMeta}>Phone: {member.phone}</Text>
                  <View style={styles.statusRow}>
                    <View
                      style={[
                        styles.statusDot,
                        member.status === "ACTIVE"
                          ? styles.statusDotActive
                          : member.status === "AWAY"
                            ? styles.statusDotAway
                            : styles.statusDotLeave,
                      ]}
                    />
                    <Text style={styles.statusText}>
                      {staffStatusLabel(member)}
                    </Text>
                  </View>
                </View>

                <View style={styles.actionCol}>
                  <TouchableOpacity
                    style={styles.iconBtn}
                    onPress={() => openEdit(member)}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${member.name}`}
                  >
                    <Ionicons name="pencil" size={18} color="#C9C9D6" />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.iconBtn}
                    onPress={() => confirmDelete(member)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${member.name}`}
                  >
                    <Ionicons name="trash-outline" size={18} color="#F87171" />
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
        </LinearGradient>
      </ScrollView>

      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeModal}
      >
        <Pressable style={styles.modalBackdrop} onPress={closeModal}>
          <KeyboardAvoidingView
            behavior="padding"
            automaticOffset
            style={styles.modalAvoid}
          >
            <Pressable
              style={styles.modalSheet}
              onPress={(e) => e.stopPropagation()}
            >
              <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>
                {editingStaff ? "Edit Staff Member" : "Add Staff Member"}
              </Text>

              <Text style={styles.label}>Name</Text>
              <TextInput
                style={styles.input}
                value={form.name}
                onChangeText={(value) => setField("name", value)}
                placeholder="Full name"
                placeholderTextColor="#777"
                editable={!isSaving}
              />

              <Text style={styles.label}>Role / Title</Text>
              <TextInput
                style={styles.input}
                value={form.title}
                onChangeText={(value) => setField("title", value)}
                placeholder="e.g. Senior Barber"
                placeholderTextColor="#777"
                editable={!isSaving}
              />

              <Text style={styles.label}>Phone</Text>
              <TextInput
                style={styles.input}
                value={form.phone}
                onChangeText={(value) =>
                  setField("phone", sanitizePhoneInput(value))
                }
                placeholder="10-digit mobile number"
                placeholderTextColor="#777"
                keyboardType="number-pad"
                maxLength={10}
                editable={!isSaving}
              />

              <Text style={styles.label}>Status</Text>
              <View style={styles.statusToggleRow}>
                <TouchableOpacity
                  style={[
                    styles.statusChip,
                    form.status === "ACTIVE" && styles.statusChipActive,
                  ]}
                  onPress={() => setField("status", "ACTIVE")}
                  disabled={isSaving}
                >
                  <Text
                    style={[
                      styles.statusChipText,
                      form.status === "ACTIVE" && styles.statusChipTextActive,
                    ]}
                  >
                    Active
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.statusChip,
                    form.status === "AWAY" && styles.statusChipAway,
                  ]}
                  onPress={() => {
                    setForm((prev) => ({
                      ...prev,
                      status: "AWAY",
                      awayUntilDate: prev.awayUntilDate || todayDateKey(),
                      awayUntilTime: prev.awayUntilTime || defaultAwayTime(),
                    }));
                    setFormError("");
                  }}
                  disabled={isSaving}
                >
                  <Text
                    style={[
                      styles.statusChipText,
                      form.status === "AWAY" && styles.statusChipTextActive,
                    ]}
                  >
                    Away
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.statusChip,
                    form.status === "ON_LEAVE" && styles.statusChipLeave,
                  ]}
                  onPress={() => setField("status", "ON_LEAVE")}
                  disabled={isSaving}
                >
                  <Text
                    style={[
                      styles.statusChipText,
                      form.status === "ON_LEAVE" && styles.statusChipTextActive,
                    ]}
                  >
                    On Leave
                  </Text>
                </TouchableOpacity>
              </View>

              {form.status === "AWAY" ? (
                <>
                  <Text style={styles.label}>Back on date (YYYY-MM-DD)</Text>
                  <TextInput
                    style={styles.input}
                    value={form.awayUntilDate}
                    onChangeText={(value) => setField("awayUntilDate", value)}
                    placeholder={todayDateKey()}
                    placeholderTextColor="#777"
                    editable={!isSaving}
                    autoCapitalize="none"
                  />
                  <Text style={styles.label}>Back at time (HH:mm, 24h)</Text>
                  <TextInput
                    style={styles.input}
                    value={form.awayUntilTime}
                    onChangeText={(value) => setField("awayUntilTime", value)}
                    placeholder="15:00"
                    placeholderTextColor="#777"
                    editable={!isSaving}
                    autoCapitalize="none"
                  />
                </>
              ) : null}

              {form.status === "ON_LEAVE" ? (
                <>
                  <Text style={styles.label}>Return date (YYYY-MM-DD)</Text>
                  <TextInput
                    style={styles.input}
                    value={form.leaveReturnDate}
                    onChangeText={(value) => setField("leaveReturnDate", value)}
                    placeholder="2026-10-01"
                    placeholderTextColor="#777"
                    editable={!isSaving}
                    autoCapitalize="none"
                  />
                </>
              ) : null}

              {formError ? (
                <Text style={styles.errorText}>{formError}</Text>
              ) : null}

              <TouchableOpacity
                style={[styles.saveButton, isSaving && styles.buttonDisabled]}
                onPress={() => {
                  void handleSave();
                }}
                disabled={isSaving}
                accessibilityRole="button"
                accessibilityState={{ disabled: isSaving, busy: isSaving }}
              >
                {isSaving ? (
                  <ActivityIndicator color="#111" />
                ) : (
                  <Text style={styles.saveButtonText}>
                    {editingStaff ? "Save Changes" : "Add Staff"}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.modalClose}
                onPress={closeModal}
                disabled={isSaving}
              >
                <Text style={styles.modalCloseText}>Cancel</Text>
              </TouchableOpacity>
              </KeyboardAwareScrollView>
            </Pressable>
          </KeyboardAvoidingView>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#09090F",
  },

  scrollContent: {
    paddingHorizontal: 20,
    paddingVertical: 16,
    paddingBottom: 32,
  },

  card: {
    borderRadius: 24,
    paddingHorizontal: 20,
    paddingVertical: 24,
  },

  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 20,
  },

  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },

  headerSpacer: {
    width: 40,
  },

  heading: {
    color: "#fff",
    fontSize: 20,
    fontWeight: "700",
  },

  addButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#F97316",
    borderRadius: 16,
    minHeight: 52,
    marginBottom: 24,
  },

  addButtonText: {
    color: "#111",
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: 0.3,
  },

  sectionTitle: {
    color: "#C9C9D6",
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 14,
  },

  loader: {
    marginTop: 32,
    marginBottom: 16,
  },

  emptyText: {
    color: "#8B8BA7",
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
  },

  errorBox: {
    marginTop: 8,
  },

  errorText: {
    color: "#F87171",
    fontSize: 14,
    marginTop: 8,
  },

  retryButton: {
    marginTop: 12,
    alignSelf: "flex-start",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.2)",
  },

  retryButtonText: {
    color: "#fff",
    fontWeight: "600",
  },

  staffRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.1)",
  },

  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#1A1A26",
    borderWidth: 1,
    borderColor: "#2A2A3A",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },

  avatarText: {
    color: "#F97316",
    fontSize: 14,
    fontWeight: "700",
  },

  staffInfo: {
    flex: 1,
    minWidth: 0,
  },

  staffName: {
    color: "#fff",
    fontSize: 16,
    fontWeight: "700",
  },

  staffTitle: {
    color: "#8B8BA7",
    fontSize: 14,
    marginTop: 2,
  },

  staffMeta: {
    color: "#C9C9D6",
    fontSize: 13,
    marginTop: 6,
  },

  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
  },

  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },

  statusDotActive: {
    backgroundColor: "#4ADE80",
  },

  statusDotAway: {
    backgroundColor: "#60A5FA",
  },

  statusDotLeave: {
    backgroundColor: "#FBBF24",
  },

  statusText: {
    color: "#C9C9D6",
    fontSize: 13,
  },

  actionCol: {
    gap: 10,
    marginLeft: 8,
  },

  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "#1A1A26",
    alignItems: "center",
    justifyContent: "center",
  },

  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.65)",
    justifyContent: "flex-end",
  },

  modalAvoid: {
    flex: 1,
    justifyContent: "flex-end",
  },

  modalSheet: {
    maxHeight: "100%",
    flexShrink: 1,
    backgroundColor: "#14141F",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    borderWidth: 1,
    borderColor: "#2A2A3A",
  },

  modalTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "700",
    marginBottom: 8,
  },

  label: {
    color: "#C9C9D6",
    fontSize: 14,
    marginBottom: 8,
    marginTop: 12,
  },

  input: {
    backgroundColor: "#1A1A26",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#2A2A3A",
    color: "#fff",
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 16,
  },

  statusToggleRow: {
    flexDirection: "row",
    gap: 10,
  },

  statusChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#2A2A3A",
    backgroundColor: "#1A1A26",
    alignItems: "center",
    justifyContent: "center",
  },

  statusChipActive: {
    borderColor: "#4ADE80",
    backgroundColor: "rgba(74,222,128,0.12)",
  },

  statusChipAway: {
    borderColor: "#60A5FA",
    backgroundColor: "rgba(96,165,250,0.12)",
  },

  statusChipLeave: {
    borderColor: "#FBBF24",
    backgroundColor: "rgba(251,191,36,0.12)",
  },

  statusChipText: {
    color: "#8B8BA7",
    fontWeight: "600",
  },

  statusChipTextActive: {
    color: "#fff",
  },

  saveButton: {
    marginTop: 20,
    backgroundColor: "#F97316",
    borderRadius: 16,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
  },

  buttonDisabled: {
    opacity: 0.7,
  },

  saveButtonText: {
    color: "#111",
    fontSize: 16,
    fontWeight: "700",
  },

  modalClose: {
    marginTop: 12,
    alignItems: "center",
    paddingVertical: 10,
  },

  modalCloseText: {
    color: "#8B8BA7",
    fontSize: 15,
    fontWeight: "600",
  },
});
