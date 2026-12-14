"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import ApartmentSalesContentView from "@/components/apartment-sales/ApartmentSalesContentView";
import { ApartmentSaleExpandedRow } from "@/components/apartment-sales/ApartmentSaleExpandedRow";
import type { ApartmentSaleTerminateFormState } from "@/components/apartment-sales/ApartmentSaleDialogs";
import type { ApartmentRow, ApartmentSaleRow, CustomerRow } from "@/db/localDB";
import { createApartmentSalesColumns } from "@/components/apartment-sales/apartment-sale.columns";
import {
  createEmptyApartmentSaleForm,
  type ApartmentSaleFormData,
} from "@/components/apartment-sales/apartment-sale.type";
import {
  DEFAULTED_MIN_CHARGE_RATE,
  DEFAULTED_SUGGESTED_CHARGE_RATE,
  LOCAL_LIST_PAGE_SIZE,
  TERMINATED_SUGGESTED_CHARGE_RATE,
  buildSalePayload,
  canDeleteRow,
  customerRemainingAmount,
  resolveRowEditScope,
  toForm,
  toMoney2,
} from "@/components/apartment-sales/apartment-sale.page-helpers";

import { loadAllSaleApartments, loadAllSaleCustomers } from "@/components/apartment-sales/apartment-sale.lookups";
import {
  apartmentSaleApprove,
  apartmentSaleDelete,
  apartmentSaleHandoverKey,
  apartmentSaleIssueDeed,
  apartmentSaleListLocal,
  apartmentSalePullToLocal,
  apartmentSaleReject,
  apartmentSaleTerminate,
  apartmentSaleUpdate,
  type ApartmentSaleTerminateInput,
} from "@/modules/apartment-sales/apartment-sales.repo";
import { apartmentSaleMunicipalityRemainingMapLocal } from "@/modules/apartment-sale-financials/apartment-sale-financials.repo";
import { installmentsPaidTotalsBySaleUuidLocal, installmentsPullToLocal } from "@/modules/installments/installments.repo";
import { notifyError } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import { subscribeAppEvent } from "@/lib/appEvents";
import { apartmentsPullToLocal } from "@/modules/apartments/apartments.repo";
import { customersPullToLocal } from "@/modules/customers/customers.repo";
import type { RootState } from "@/store/store";
import { useLanguage } from "../../../app/context/LanguageContext";

type ApartmentSalesPageContentProps = {
  refreshKey?: number;
};

type SelectOption = {
  value: string;
  label: string;
};

function getStatus(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function buildCustomerAssignedCount(rows: ApartmentSaleRow[]): Map<number, number> {
  const countByCustomer = new Map<number, number>();
  const seenCustomerApartment = new Set<string>();

  for (const sale of rows) {
    const customerId = Number(sale.customer_id);
    const apartmentId = Number(sale.apartment_id);
    const status = getStatus(sale.status);

    if (!Number.isFinite(customerId) || customerId <= 0) continue;
    if (!Number.isFinite(apartmentId) || apartmentId <= 0) continue;
    if (status === "cancelled" || status === "terminated" || status === "defaulted") continue;

    const uniqueKey = `${customerId}:${apartmentId}`;
    if (seenCustomerApartment.has(uniqueKey)) continue;

    seenCustomerApartment.add(uniqueKey);
    countByCustomer.set(customerId, (countByCustomer.get(customerId) ?? 0) + 1);
  }
  return countByCustomer;
}

function buildCustomerOptions(
  customers: CustomerRow[],
  assignedCountById: Map<number, number>,
  tr: (text: string) => string
): SelectOption[] {
  return customers
    .filter((item) => typeof item.id === "number" && item.id > 0)
    .map((item) => ({
      value: String(item.id),
      label: `${item.name} - ${tr("Assigned")}: ${assignedCountById.get(item.id ?? 0) ?? 0}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function buildApartmentOptions(
  apartments: ApartmentRow[],
  selectedApartmentId: string,
  isEditing: boolean
): SelectOption[] {
  return apartments
    .filter((item) => {
      if (typeof item.id !== "number" || item.id <= 0) return false;
      const isAvailable = getStatus(item.status) === "available";
      const isSelected = isEditing && String(item.id) === String(selectedApartmentId);
      return isAvailable || isSelected;
    })
    .map((item) => ({
      value: String(item.id),
      label: `${item.apartment_code} - Unit ${item.unit_number}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function buildCustomerLabelMap(customers: CustomerRow[]): Map<number, string> {
  
  const map = new Map<number, string>();
  for (const item of customers) {
    if (!item.id || item.id <= 0) continue;
    map.set(item.id, item.name);
  }
  return map;
}

function buildApartmentLabelMap(apartments: ApartmentRow[]): Map<number, string> {
  const map = new Map<number, string>();
  for (const item of apartments) {
    if (!item.id || item.id <= 0) continue;
    map.set(item.id, `${item.apartment_code} - Unit ${item.unit_number}`);
  }
  return map;
}

export default function ApartmentSalesPageContent({ refreshKey = 0 }: ApartmentSalesPageContentProps) {
  const { tr } = useLanguage();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const user = useSelector((s: RootState) => s.auth.user);
  const permissions = user?.permissions ?? [];
  const isAdmin = hasAnyRole(user?.roles ?? [], "Admin");
  const canManageSales = isAdmin || permissions.includes("sales.create");
  const canApproveDeed = isAdmin || permissions.includes("sales.approve");
  const canApproveSale = isAdmin || permissions.includes("sales.approve");
  const readOnly = !canManageSales;
  const readOnlyMessage = tr("Read-only access. You do not have permission to create/update/delete sales.");

  const [rows, setRows] = useState<ApartmentSaleRow[]>([]);
  const [installmentPaidBySaleUuid, setInstallmentPaidBySaleUuid] = useState<Map<string, number>>(() => new Map());
  const [municipalityRemainingBySaleUuid, setMunicipalityRemainingBySaleUuid] = useState<Map<string, number>>(
    () => new Map()
  );
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [apartments, setApartments] = useState<ApartmentRow[]>([]);
  const [form, setForm] = useState<ApartmentSaleFormData>(createEmptyApartmentSaleForm());
  const [formError, setFormError] = useState<string | null>(null);
  const [editingUuid, setEditingUuid] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const [pendingDelete, setPendingDelete] = useState<ApartmentSaleRow | null>(null);
  const [pendingApprove, setPendingApprove] = useState<ApartmentSaleRow | null>(null);
  const [pendingReject, setPendingReject] = useState<ApartmentSaleRow | null>(null);
  const [pendingHandover, setPendingHandover] = useState<ApartmentSaleRow | null>(null);
  const [handoverSubmitting, setHandoverSubmitting] = useState(false);
  const [handoverError, setHandoverError] = useState<string | null>(null);
  const [pendingTerminate, setPendingTerminate] = useState<ApartmentSaleRow | null>(null);
  const [terminateSubmitting, setTerminateSubmitting] = useState(false);
  const [terminateError, setTerminateError] = useState<string | null>(null);
  const [terminateForm, setTerminateForm] = useState<ApartmentSaleTerminateFormState>({
    reason: "",
    status: "terminated",
    vacated_at: new Date().toISOString().slice(0, 10),
    termination_charge: "0",
  });
  const [pendingIssueDeed, setPendingIssueDeed] = useState<ApartmentSaleRow | null>(null);
  const [deedIssuing, setDeedIssuing] = useState(false);
  const [deedIssueError, setDeedIssueError] = useState<string | null>(null);

  const isEditing = Boolean(editingUuid);

  const getSalePaidTotal = useCallback(
    (row?: ApartmentSaleRow | null): number => {
      if (!row) return 0;
      const customerReceivable = Math.max(
        0,
        toMoney2(Number(row.net_price ?? Number(row.total_price) - Number(row.discount)) * 0.85)
      );

      const paidFromMap = installmentPaidBySaleUuid.get(row.uuid);
      if (typeof paidFromMap === "number" && Number.isFinite(paidFromMap)) {
        return Math.max(0, toMoney2(paidFromMap));
      }

      const paidFromRow = Number(row.installments_paid_total ?? 0);
      if (Number.isFinite(paidFromRow)) {
        if (row.payment_type !== "installment" && Number(row.installments_count ?? 0) <= 0 && paidFromRow <= 0) {
          return String(row.status ?? "").trim().toLowerCase() === "completed"
            ? Math.max(0, customerReceivable)
            : 0;
        }
        return Math.max(0, toMoney2(paidFromRow));
      }

      return 0;
    },
    [installmentPaidBySaleUuid]
  );

  const defaultedMinCharge = useCallback((paidTotal: number): number => {
    return toMoney2(Math.max(0, paidTotal) * DEFAULTED_MIN_CHARGE_RATE);
  }, []);

  const suggestedCharge = useCallback(
    (status: "terminated" | "defaulted", paidTotal: number): number => {
      const safePaid = Math.max(0, paidTotal);
      const rate = status === "defaulted" ? DEFAULTED_SUGGESTED_CHARGE_RATE : TERMINATED_SUGGESTED_CHARGE_RATE;
      const charge = toMoney2(safePaid * rate);

      if (status === "defaulted") {
        return Math.max(defaultedMinCharge(safePaid), charge);
      }
      return charge;
    },
    [defaultedMinCharge]
  );

  const loadLookups = useCallback(async () => {
    const [customerRows, apartmentRows] = await Promise.all([loadAllSaleCustomers(), loadAllSaleApartments()]);
    setCustomers(customerRows);
    setApartments(apartmentRows);
  }, []);

  const loadLocal = useCallback(async () => {
    const local = await apartmentSaleListLocal({ page: 1, pageSize: LOCAL_LIST_PAGE_SIZE });
    const localRows = local.items.map((item) => ({ ...item }));

    const [remainingMap, paidMap] = await Promise.all([
      apartmentSaleMunicipalityRemainingMapLocal(localRows.map((item) => item.uuid)),
      installmentsPaidTotalsBySaleUuidLocal(localRows.map((item) => item.uuid)),
    ]);

    const patchedRows = localRows.map((item) => {
      const paid = paidMap.get(item.uuid);
      if (typeof paid !== "number" || !Number.isFinite(paid)) return item;
      return {
        ...item,
        installments_paid_total: Number(paid.toFixed(2)),
        has_paid_installments: paid > 0,
      };
    });

    setRows(patchedRows);
    setMunicipalityRemainingBySaleUuid(remainingMap);
    setInstallmentPaidBySaleUuid(paidMap);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);

    try {
      await Promise.all([loadLocal(), loadLookups()]);

      const results = await Promise.allSettled([
        apartmentSalePullToLocal(),
        installmentsPullToLocal(),
        customersPullToLocal(),
        apartmentsPullToLocal(),
      ]);
      for (const result of results) {
        if (result.status === "rejected") {
          console.warn("A sales lookup could not be refreshed; using cached records.", result.reason);
        }
      }
      // A successful pull may have updated the cache even when another pull failed.
      await Promise.all([loadLocal(), loadLookups()]);
    } finally {
      setLoading(false);
    }
  }, [loadLocal, loadLookups]);

  useEffect(() => {
    void refresh();
  }, [refresh, refreshKey]);

  useEffect(() => {
    let loadingLocal = false;
    let loadingFull = false;
    let lastSyncAt = 0;
    let lastInstallmentEventAt = 0;

    const refreshLocalOnly = async () => {
      if (loadingLocal) return;
      loadingLocal = true;
      try {
        await loadLocal();
      } finally {
        loadingLocal = false;
      }
    };

    const refreshLocalAndLookups = async () => {
      if (loadingFull) return;
      loadingFull = true;
      try {
        await Promise.all([loadLocal(), loadLookups()]);
      } finally {
        loadingFull = false;
      }
    };

    const onSyncComplete = (event: Event) => {
      const syncedAny = Boolean((event as CustomEvent<{ syncedAny?: boolean }>).detail?.syncedAny);
      if (!syncedAny) return;

      const now = Date.now();
      if (now - lastSyncAt < 800) return;
      lastSyncAt = now;

      void refreshLocalAndLookups();
    };

    const onInstallmentsChanged = () => {
      const now = Date.now();
      if (now - lastInstallmentEventAt < 400) return;
      lastInstallmentEventAt = now;

      void refreshLocalOnly();
    };

    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    const unsubscribeSalesChanged = subscribeAppEvent("apartment_sales:changed", () => {
      void refreshLocalAndLookups();
    });
    const unsubscribeInstallmentsChanged = subscribeAppEvent("installments:changed", onInstallmentsChanged);

    return () => {
      window.removeEventListener("sync:complete", onSyncComplete as EventListener);
      unsubscribeSalesChanged();
      unsubscribeInstallmentsChanged();
    };
  }, [loadLocal, loadLookups]);

  const customerAssignedCountById = useMemo(() => buildCustomerAssignedCount(rows), [rows]);
  const pendingApprovalCount = useMemo(
    () => rows.filter((row) => getStatus(row.status) === "pending").length,
    [rows]
  );
  const activeFilterTab = useMemo(() => {
    if (!canApproveSale) return "all" as const;
    return searchParams.get("tab") === "pending-approval" ? ("pending-approval" as const) : ("all" as const);
  }, [canApproveSale, searchParams]);
  const visibleRows = useMemo(() => {
    if (activeFilterTab !== "pending-approval") return rows;
    return rows.filter((row) => getStatus(row.status) === "pending");
  }, [activeFilterTab, rows]);
  const customerOptions = useMemo(
    () => buildCustomerOptions(customers, customerAssignedCountById, tr),
    [customers, customerAssignedCountById, tr]
  );
  const apartmentOptions = useMemo(
    () => buildApartmentOptions(apartments, form.apartment_id, isEditing),
    [apartments, form.apartment_id, isEditing]
  );
  const customerLabelById = useMemo(() => buildCustomerLabelMap(customers), [customers]);
  const apartmentLabelById = useMemo(() => buildApartmentLabelMap(apartments), [apartments]);

  const openHandoverDialog = useCallback(
    (row: ApartmentSaleRow) => {
      const status = getStatus(row.status);
      if (status === "pending") {
        notifyError(tr("Admin approval is required before key handover."));
        return;
      }
      if (status === "cancelled" || status === "terminated" || status === "defaulted") {
        notifyError(tr("Cannot hand over keys for cancelled/terminated/defaulted sale."));
        return;
      }
      if (getStatus(row.key_handover_status) === "handed_over") {
        notifyError(tr("Key is already handed over."));
        return;
      }

      const hasInstallmentPayment = row.payment_type === "installment" && getSalePaidTotal(row) > 0;
      const canHandover = Boolean(row.can_handover_key || row.has_first_installment_paid || hasInstallmentPayment);
      if (!canHandover) {
        notifyError(tr("At least one installment payment must be recorded before key handover."));
        return;
      }

      setHandoverError(null);
      setPendingHandover(row);
    },
    [getSalePaidTotal, tr]
  );

  const openTerminateDialog = useCallback(
    (row: ApartmentSaleRow) => {
      const status = getStatus(row.status);
      if (status === "pending") {
        notifyError(tr("Pending sales should be approved or deleted before termination workflow is used."));
        return;
      }
      if (status === "cancelled" || status === "terminated" || status === "defaulted" || status === "completed") {
        notifyError(tr("Sale is already completed/cancelled/terminated/defaulted."));
        return;
      }
      if (getStatus(row.deed_status) === "issued") {
        notifyError(tr("Cannot terminate sale after deed issuance."));
        return;
      }

      const paidTotal = getSalePaidTotal(row);
      setTerminateError(null);
      setTerminateForm({
        reason: "",
        status: "terminated",
        vacated_at: new Date().toISOString().slice(0, 10),
        termination_charge: String(suggestedCharge("terminated", paidTotal)),
      });
      setPendingTerminate(row);
    },
    [getSalePaidTotal, suggestedCharge, tr]
  );

  const openIssueDeedDialog = useCallback(
    (row: ApartmentSaleRow) => {
      if (getStatus(row.deed_status) === "issued") {
        notifyError(tr("Ownership deed is already issued for this sale."));
        return;
      }

      const status = getStatus(row.status);
      if (status === "cancelled" || status === "terminated" || status === "defaulted") {
        notifyError(tr("Cannot issue deed for cancelled/terminated/defaulted sale."));
        return;
      }

      const municipalityRemaining = Number(municipalityRemainingBySaleUuid.get(row.uuid) ?? 0);
      if (municipalityRemaining > 0) {
        notifyError(`${tr("Municipality remaining must be zero before deed issuance.")} ${tr("Remaining")}: $${municipalityRemaining.toFixed(2)}`);
        return;
      }

      const customerRemaining = customerRemainingAmount(row, installmentPaidBySaleUuid);
      if (customerRemaining > 0) {
        notifyError(`${tr("Customer payment is not complete yet.")} ${tr("Remaining")}: $${customerRemaining.toFixed(2)}`);
        return;
      }

      setDeedIssueError(null);
      setPendingIssueDeed(row);
    },
    [installmentPaidBySaleUuid, municipalityRemainingBySaleUuid, tr]
  );

  const closeForm = useCallback(() => {
    setEditingUuid(null);
    setFormError(null);
    setForm(createEmptyApartmentSaleForm());
  }, []);

  const openApproveDialog = useCallback(
    (row: ApartmentSaleRow) => {
      if (!canApproveSale) {
        notifyError(tr("Only admin users can approve apartment sales."));
        return;
      }
      if (getStatus(row.status) !== "pending") {
        notifyError(tr("Only pending apartment sales can be approved."));
        return;
      }
      setPendingApprove(row);
    },
    [canApproveSale, tr]
  );

  const handleApproveSale = useCallback(async () => {
    if (!canApproveSale) {
      notifyError(tr("Only admin users can approve apartment sales."));
      return;
    }
    if (!pendingApprove?.uuid) return;

    try {
      await apartmentSaleApprove(pendingApprove.uuid);
      if (editingUuid === pendingApprove.uuid) closeForm();
      setPendingApprove(null);
      await refresh();
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Failed to approve sale."));
    }
  }, [canApproveSale, closeForm, editingUuid, pendingApprove, refresh, tr]);

  const closeApproveDialog = useCallback(() => {
    setPendingApprove(null);
  }, []);

  const openRejectDialog = useCallback(
    (row: ApartmentSaleRow) => {
      if (!canApproveSale) {
        notifyError(tr("Only admin users can reject apartment sales."));
        return;
      }
      if (getStatus(row.status) !== "pending") {
        notifyError(tr("Only pending apartment sales can be rejected."));
        return;
      }
      setPendingReject(row);
    },
    [canApproveSale, tr]
  );

  const handleRejectSale = useCallback(async () => {
    if (!canApproveSale) {
      notifyError(tr("Only admin users can reject apartment sales."));
      return;
    }
    if (!pendingReject?.uuid) return;

    try {
      await apartmentSaleReject(pendingReject.uuid);
      if (editingUuid === pendingReject.uuid) closeForm();
      setPendingReject(null);
      await refresh();
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Failed to reject sale."));
    }
  }, [canApproveSale, closeForm, editingUuid, pendingReject, refresh, tr]);

  
  const openSalePrintPage = useCallback((row: ApartmentSaleRow) => {
    if (typeof window === "undefined") return;
    window.open(`/print/apartment-sale-bill?uuid=${encodeURIComponent(row.uuid)}`, "_blank", "noopener,noreferrer");
  }, []);

  const openDeedPrintPage = useCallback((row: ApartmentSaleRow) => {
    if (typeof window === "undefined") return;
    window.open(`/print/apartment-sale-deed?uuid=${encodeURIComponent(row.uuid)}`, "_blank", "noopener,noreferrer");
  }, []);

  const salesColumns = useMemo(
    () =>
      createApartmentSalesColumns({
        customerLabelById,
        apartmentLabelById,
        tr,
        onPrintSale: openSalePrintPage,
        onPrintDeed: openDeedPrintPage,
        canManageSales,
        canApproveSale,
        onApproveSale:
          canApproveSale
            ? (row) => {
                openApproveDialog(row);
              }
            : undefined,
        onRejectSale:
          canApproveSale
            ? (row) => {
                openRejectDialog(row);
              }
            : undefined,
        canIssueDeed: canApproveDeed,
        installmentPaidBySaleUuid,
        municipalityRemainingBySaleUuid,
        onHandoverKey: canManageSales ? openHandoverDialog : undefined,
        onTerminate: canManageSales ? openTerminateDialog : undefined,
        onIssueDeed: canApproveDeed ? openIssueDeedDialog : undefined,
      }),
    [
      apartmentLabelById,
      canApproveDeed,
      canApproveSale,
      canManageSales,
      customerLabelById,
      tr,
      openApproveDialog,
      installmentPaidBySaleUuid,
      municipalityRemainingBySaleUuid,
      openRejectDialog,
      openHandoverDialog,
      openIssueDeedDialog,
      openSalePrintPage,
      openDeedPrintPage,
      openTerminateDialog,
    ]
  );

  const renderExpandedSaleRow = useCallback(
    (row: ApartmentSaleRow) => {
      const customerLabel = customerLabelById.get(row.customer_id) ?? `Customer #${row.customer_id}`;
      const apartmentLabel = apartmentLabelById.get(row.apartment_id) ?? `Apartment #${row.apartment_id}`;
      const paidTotal = getSalePaidTotal(row);
      const customerRemaining = customerRemainingAmount(row, installmentPaidBySaleUuid);

      const municipalityRemainingRaw = municipalityRemainingBySaleUuid.get(row.uuid);
      const municipalityRemaining =
        typeof municipalityRemainingRaw === "number" && Number.isFinite(municipalityRemainingRaw)
          ? Math.max(0, municipalityRemainingRaw)
          : 0;

      return (
        <ApartmentSaleExpandedRow
          row={row}
          customerLabel={customerLabel}
          apartmentLabel={apartmentLabel}
          paidTotal={paidTotal}
          customerRemaining={customerRemaining}
          municipalityRemaining={municipalityRemaining}
        />
      );
    },
    [apartmentLabelById, customerLabelById, getSalePaidTotal, installmentPaidBySaleUuid, municipalityRemainingBySaleUuid]
  );

  const applyApartmentSelection = useCallback(
    (apartmentId: string) => {
      setForm((prev) => {
        const selected = apartments.find((item) => String(item.id) === apartmentId);
        const totalPrice =
          selected && typeof selected.total_price === "number" && Number.isFinite(selected.total_price)
            ? selected.total_price
            : null;

        return {
          ...prev,
          apartment_id: apartmentId,
          total_price: totalPrice !== null ? String(totalPrice) : prev.total_price,
        };
      });
    },
    [apartments]
  );

  const openEditForm = useCallback(
    (row: ApartmentSaleRow) => {
      if (readOnly) {
        notifyError(readOnlyMessage);
        return;
      }

      const scope = resolveRowEditScope(row);
      if (scope === "none") {
        notifyError(tr("Sale is locked. Use Financials button for breakdown and receipts."));
        return;
      }

      setEditingUuid(row.uuid);
      setFormError(null);
      setForm(toForm(row));
    },
    [readOnly, readOnlyMessage, tr]
  );

  const openDeleteDialog = useCallback(
    (row: ApartmentSaleRow) => {
      if (readOnly) {
        notifyError(readOnlyMessage);
        return;
      }

      if (!canDeleteRow(row)) {
        notifyError(tr("Sale can only be deleted when it has no recorded payments and no closed workflow history."));
        return;
      }

      setPendingDelete(row);
    },
    [readOnly, readOnlyMessage, tr]
  );

  const handleSave = useCallback(async () => {
    if (readOnly) {
      notifyError(readOnlyMessage);
      return;
    }
    if (saving) return;

    setSaving(true);
    setFormError(null);

    try {
      const payload = buildSalePayload(form);
      if (!editingUuid) {
        setFormError(tr("Only edit mode is allowed in this section."));
        return;
      }

      await apartmentSaleUpdate(editingUuid, payload);
      closeForm();
      await refresh();
    } catch (error: unknown) {
      setFormError(error instanceof Error ? tr(error.message) : tr("Save failed."));
    } finally {
      setSaving(false);
    }
  }, [closeForm, editingUuid, form, readOnly, readOnlyMessage, refresh, saving, tr]);

  const handleDelete = useCallback(async () => {
    if (readOnly) {
      notifyError(readOnlyMessage);
      return;
    }
    if (!pendingDelete?.uuid) return;

    try {
      await apartmentSaleDelete(pendingDelete.uuid);
      if (editingUuid === pendingDelete.uuid) closeForm();
      setPendingDelete(null);
      await refresh();
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Delete failed."));
    }
  }, [closeForm, editingUuid, pendingDelete, readOnly, readOnlyMessage, refresh, tr]);

  const handleHandoverKey = useCallback(async () => {
    if (!canManageSales) {
      notifyError(tr("You do not have permission to hand over keys."));
      return;
    }
    if (!pendingHandover?.uuid || handoverSubmitting) return;

    setHandoverSubmitting(true);
    setHandoverError(null);
    try {
      await apartmentSaleHandoverKey(pendingHandover.uuid);
      setPendingHandover(null);
      await refresh();
    } catch (error: unknown) {
      setHandoverError(error instanceof Error ? tr(error.message) : tr("Failed to hand over key."));
    } finally {
      setHandoverSubmitting(false);
    }
  }, [canManageSales, handoverSubmitting, pendingHandover, refresh, tr]);

  const handleTerminate = useCallback(async () => {
    if (!canManageSales) {
      notifyError(tr("You do not have permission to terminate sales."));
      return;
    }
    if (!pendingTerminate?.uuid || terminateSubmitting) return;

    const reason = terminateForm.reason.trim();
    if (!reason) {
      setTerminateError(tr("Termination reason is required."));
      return;
    }

    const charge = Number(terminateForm.termination_charge);
    if (!Number.isFinite(charge) || charge < 0) {
      setTerminateError(tr("Termination charge must be 0 or positive number."));
      return;
    }

    const paidTotal = getSalePaidTotal(pendingTerminate);
    if (charge > paidTotal + 0.0001) {
      setTerminateError(`${tr("Termination charge cannot exceed paid amount")} (${paidTotal.toFixed(2)} USD).`);
      return;
    }

    const minDefaultCharge = defaultedMinCharge(paidTotal);
    if (terminateForm.status === "defaulted" && charge + 0.0001 < minDefaultCharge) {
      setTerminateError(`${tr("Defaulted status requires at least")} ${minDefaultCharge.toFixed(2)} USD ${tr("charge")}.`);
      return;
    }

    const payload: ApartmentSaleTerminateInput = {
      reason,
      status: terminateForm.status,
      vacated_at: terminateForm.vacated_at || undefined,
      termination_charge: charge,
    };

    setTerminateSubmitting(true);
    setTerminateError(null);
    try {
      await apartmentSaleTerminate(pendingTerminate.uuid, payload);
      setPendingTerminate(null);
      await refresh();
    } catch (error: unknown) {
      setTerminateError(error instanceof Error ? tr(error.message) : tr("Failed to terminate sale."));
    } finally {
      setTerminateSubmitting(false);
    }
  }, [canManageSales, defaultedMinCharge, getSalePaidTotal, pendingTerminate, refresh, terminateForm, terminateSubmitting, tr]);

  const handleIssueDeed = useCallback(async () => {
    if (!canApproveDeed) {
      notifyError(tr("Only admin users can approve and issue ownership deed."));
      return;
    }
    if (!pendingIssueDeed?.uuid || deedIssuing) return;

    setDeedIssuing(true);
    setDeedIssueError(null);
    try {
      await apartmentSaleIssueDeed(pendingIssueDeed.uuid);
      setPendingIssueDeed(null);
      await refresh();
    } catch (error: unknown) {
      setDeedIssueError(error instanceof Error ? tr(error.message) : tr("Failed to issue ownership deed."));
    } finally {
      setDeedIssuing(false);
    }
  }, [canApproveDeed, deedIssuing, pendingIssueDeed, refresh, tr]);

  const terminatePaidTotal = useMemo(() => getSalePaidTotal(pendingTerminate), [getSalePaidTotal, pendingTerminate]);
 
  const terminateDefaultedMinCharge = useMemo(
    () => defaultedMinCharge(terminatePaidTotal),
    [defaultedMinCharge, terminatePaidTotal]
  );

  const terminateSuggestedCharge = useMemo(
    () => suggestedCharge(terminateForm.status, terminatePaidTotal),
    [suggestedCharge, terminateForm.status, terminatePaidTotal]
  );

  const handleFilterTabChange = useCallback(
    (tab: "all" | "pending-approval") => {
      const params = new URLSearchParams(searchParams.toString());
      if (tab === "pending-approval") {
        params.set("tab", "pending-approval");
      } else {
        params.delete("tab");
      }

      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams]
  );
 
  return (
    <ApartmentSalesContentView
      formOpen={Boolean(editingUuid)}
      form={form}
      formError={formError}
      saving={saving}
      customerOptions={customerOptions}
      apartmentOptions={apartmentOptions}
      onApartmentSelect={applyApartmentSelection}
      onFormChange={setForm}
      onFormCancel={closeForm}
      onFormSubmit={() => {
        void handleSave();
      }}
      rows={visibleRows}
      loading={loading}
      salesColumns={salesColumns}
      renderExpandedSaleRow={renderExpandedSaleRow}
      showApprovalFilterTabs={canApproveSale}
      activeFilterTab={activeFilterTab}
      pendingApprovalCount={pendingApprovalCount}
      onFilterTabChange={handleFilterTabChange}
      onEdit={readOnly ? undefined : openEditForm}
      onDelete={readOnly ? undefined : openDeleteDialog}
      dialogsProps={{
        pendingDelete,
        onCloseDelete: () => setPendingDelete(null),
        onConfirmDelete: () => {
          void handleDelete();
        },
        pendingApprove,
        onCloseApprove: closeApproveDialog,
        onConfirmApprove: () => {
          void handleApproveSale();
        },
        pendingReject,
        onCloseReject: () => setPendingReject(null),
        onConfirmReject: () => {
          void handleRejectSale();
        },
        pendingHandover,
        handoverSubmitting,
        handoverError,
        onCloseHandover: () => {
          if (handoverSubmitting) return;
          setPendingHandover(null);
          setHandoverError(null);
        },
        onConfirmHandover: () => {
          void handleHandoverKey();
        },
        pendingTerminate,
        terminateSubmitting,
        terminateError,
        terminateForm,
        onTerminateFormChange: setTerminateForm,
        onTerminateStatusChange: (nextStatus) => {
          const paidTotal = getSalePaidTotal(pendingTerminate);
          const charge = suggestedCharge(nextStatus, paidTotal);
          setTerminateForm((prev) => ({
            ...prev,
            status: nextStatus,
            termination_charge: String(charge),
          }));
        },
        terminatePaidTotal,
        terminateSuggestedCharge,
        terminateDefaultedMinCharge,
        onCloseTerminate: () => {
          if (terminateSubmitting) return;
          setPendingTerminate(null);
          setTerminateError(null);
        },
        onConfirmTerminate: () => {
          void handleTerminate();
        },
        pendingIssueDeed,
        deedIssuing,
        deedIssueError,
        onCloseIssueDeed: () => {
          if (deedIssuing) return;
          setPendingIssueDeed(null);
          setDeedIssueError(null);
        },
        onConfirmIssueDeed: () => {
          void handleIssueDeed();
        },
      }}
    />
  );
}
