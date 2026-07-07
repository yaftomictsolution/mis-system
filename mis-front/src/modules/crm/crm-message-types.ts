export const CRM_MESSAGE_TYPE_OPTIONS = [
  { value: "installment_due", label: "Monthly installment due reminder" },
  { value: "overdue", label: "Overdue payment notice" },
  { value: "deed_ready", label: "Deed collection ready notice" },
  { value: "rental_bill_due", label: "Rental payment due reminder" },
  { value: "general_follow_up", label: "General customer follow-up" },
] as const;

const CRM_MESSAGE_TYPE_LABELS: Record<string, string> = {
  installment_due: "Monthly installment due reminder",
  installment_due_reminder: "Monthly installment due reminder",
  overdue: "Overdue payment notice",
  deed_ready: "Deed collection ready notice",
  rental_bill_due: "Rental payment due reminder",
  rental_bill_due_reminder: "Rental payment due reminder",
  general_follow_up: "General customer follow-up",
};

export function getCrmMessageTypeLabel(value: string): string {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "-";

  if (CRM_MESSAGE_TYPE_LABELS[normalized]) {
    return CRM_MESSAGE_TYPE_LABELS[normalized];
  }

  return normalized
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}
