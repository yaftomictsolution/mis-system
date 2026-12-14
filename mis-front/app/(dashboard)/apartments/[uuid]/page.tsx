"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useSelector } from "react-redux";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Building2, MapPin, ScrollText, UserRound } from "lucide-react";
import RequirePermission from "@/components/auth/RequirePermission";
import { Badge } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { AccountingRequestLauncher } from "@/components/accounting/AccountingRequestLauncher";
import { DocumentPreviewModal } from "@/components/documents/DocumentPreviewModal";
import { DocumentsTable } from "@/components/documents/DocumentsTable";
import { subscribeAppEvent } from "@/lib/appEvents";
import { notifyError, notifySuccess } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import { useLanguage } from "../../../context/LanguageContext";
import {
  db,
  type ApartmentAssignmentHistoryRow,
  type ApartmentRentalRow,
  type ApartmentRow,
  type ApartmentSaleRow,
  type CustomerRow,
  type InstallmentRow,
} from "@/db/localDB";
import { apartmentPullByUuidToLocal } from "@/modules/apartments/apartments.repo";
import {
  apartmentAssignmentHistoriesListLocal,
  apartmentAssignmentHistoriesPullToLocal,
} from "@/modules/apartment-assignment-histories/apartment-assignment-histories.repo";
import { apartmentSalePullToLocal } from "@/modules/apartment-sales/apartment-sales.repo";
import {
  documentDelete,
  documentsList,
  documentsListByReferenceLocal,
  type SystemDocumentRow,
} from "@/modules/documents/documents.repo";
import { rentalsPullToLocal } from "@/modules/rentals/rentals.repo";

type ApartmentDetailsState = {
  apartment: ApartmentRow | null;
  attachments: SystemDocumentRow[];
  assignmentHistories: ApartmentAssignmentHistoryRow[];
  sales: ApartmentSaleRow[];
  rentals: ApartmentRentalRow[];
  customersById: Map<number, CustomerRow>;
  installmentsBySaleUuid: Map<string, InstallmentRow[]>;
};

type ApartmentTimelineEntry = {
  id: string;
  timestamp: number;
  badge: string;
  title: string;
  detail: string;
  href?: string;
  color: "amber" | "blue" | "emerald" | "purple" | "slate";
};

type SerializedApartmentDetailsState = {
  apartment: ApartmentRow | null;
  attachments: SystemDocumentRow[];
  assignmentHistories: ApartmentAssignmentHistoryRow[];
  sales: ApartmentSaleRow[];
  rentals: ApartmentRentalRow[];
  customers: CustomerRow[];
  installments: Array<{ saleUuid: string; rows: InstallmentRow[] }>;
};

const APARTMENT_VIEW_SNAPSHOT_PREFIX = "apartment-view:";
const APARTMENT_DETAILS_SNAPSHOT_PREFIX = "apartment-details:";

function getSnapshotStorages(): Storage[] {
  if (typeof window === "undefined") return [];

  const storages: Storage[] = [window.sessionStorage];
  if (window.localStorage !== window.sessionStorage) {
    storages.push(window.localStorage);
  }

  return storages;
}

function writeSnapshotValue(key: string, value: string): void {
  for (const storage of getSnapshotStorages()) {
    try {
      storage.setItem(key, value);
    } catch {}
  }
}

function readSnapshotValue(key: string): string | null {
  for (const storage of getSnapshotStorages()) {
    try {
      const value = storage.getItem(key);
      if (value) {
        return value;
      }
    } catch {}
  }

  return null;
}

function removeSnapshotValue(key: string): void {
  for (const storage of getSnapshotStorages()) {
    try {
      storage.removeItem(key);
    } catch {}
  }
}

function createEmptyApartmentDetailsState(): ApartmentDetailsState {
  return {
    apartment: null,
    attachments: [],
    assignmentHistories: [],
    sales: [],
    rentals: [],
    customersById: new Map<number, CustomerRow>(),
    installmentsBySaleUuid: new Map<string, InstallmentRow[]>(),
  };
}

const statusColor: Record<string, "amber" | "blue" | "emerald" | "purple" | "slate"> = {
  available: "emerald",
  reserved: "amber",
  handed_over: "blue",
  sold: "purple",
  rented: "blue",
  company_use: "amber",
  active: "blue",
  approved: "emerald",
  pending: "amber",
  pending_admin_approval: "amber",
  cancelled: "slate",
  completed: "emerald",
  terminated: "slate",
  defaulted: "amber",
  rejected: "slate",
};

function humanize(value: string | null | undefined): string {
  const text = String(value ?? "").trim();
  if (!text) return "-";
  return text.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatMoney(value: number | null | undefined): string {
  const numeric = Number(value ?? 0);
  return Number.isFinite(numeric)
    ? new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 2,
      }).format(numeric)
    : "-";
}

function formatDate(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "-";
  const date = new Date(typeof value === "number" ? value : String(value));
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString();
}

function assignmentColor(changeType: string): "amber" | "blue" | "emerald" | "purple" | "slate" {
  const normalized = String(changeType ?? "").trim().toLowerCase();
  if (normalized === "created") return "emerald";
  if (normalized === "reassigned") return "blue";
  if (normalized === "restored") return "amber";
  return "slate";
}

function buildAssignmentDetail(history: ApartmentAssignmentHistoryRow): string {
  const township = history.township_name || history.township_code || "Unassigned township";
  const project = history.project_name || "Unassigned project";
  const actor = history.created_by_user_name || "System";
  const previousTownship = history.previous_township_id ? "Moved from another township" : "Initial assignment";
  return `${project} -> ${township} • ${previousTownship} • by ${actor}`;
}

function saleOwnershipSequence(sale: ApartmentSaleRow): number {
  const sequence = Number(sale.ownership_sequence ?? 0);
  return Number.isFinite(sequence) && sequence > 0 ? sequence : 0;
}

function saleOwnershipTimestamp(sale: ApartmentSaleRow): number {
  return Number(sale.ownership_started_at ?? sale.deed_issued_at ?? sale.sale_date ?? sale.updated_at ?? 0);
}

function saleOwnershipLabel(sale: ApartmentSaleRow): string {
  const sequence = saleOwnershipSequence(sale);

  if (sale.sale_kind === "resale") {
    return sequence > 0 ? `Resale #${sequence}` : "Resale";
  }

  return sequence > 0 ? `Primary Sale #${sequence}` : "Primary Sale";
}

function isCurrentOwnerSale(apartment: ApartmentRow | null, sale: ApartmentSaleRow): boolean {
  if (!apartment) return false;

  const apartmentCurrentOwnerSaleUuid = String(apartment.current_owner_sale_uuid ?? "").trim();
  const saleUuid = String(sale.uuid ?? "").trim();
  if (apartmentCurrentOwnerSaleUuid && saleUuid && apartmentCurrentOwnerSaleUuid === saleUuid) {
    return true;
  }

  const apartmentCurrentOwnerSaleId = Number(apartment.current_owner_sale_id ?? 0);
  const saleId = Number(sale.id ?? 0);
  return apartmentCurrentOwnerSaleId > 0 && saleId > 0 && apartmentCurrentOwnerSaleId === saleId;
}

function saleSellerLabel(sale: ApartmentSaleRow, customersById: Map<number, CustomerRow>): string {
  if (sale.sale_kind !== "resale") return "-";

  return sale.seller_customer_name || customersById.get(Number(sale.seller_customer_id ?? 0))?.name || "-";
}

function dedupeByUuid<T extends { uuid?: string | null }>(rows: T[]): T[] {
  return rows.filter((row, index) => {
    const key = String(row.uuid ?? "");
    if (!key) return true;
    return rows.findIndex((candidate) => String(candidate.uuid ?? "") === key) === index;
  });
}

function buildSnapshotKeysFromIdentifier(identifier: string): string[] {
  const normalized = String(identifier ?? "").trim();
  if (!normalized) return [];

  return [...new Set([normalized, normalized.toUpperCase(), normalized.toLowerCase()])];
}

function buildSnapshotKeysFromApartment(row: ApartmentRow): string[] {
  const keys = new Set<string>();

  const uuid = String(row.uuid ?? "").trim();
  const code = String(row.apartment_code ?? "").trim();
  const numericId = typeof row.id === "number" && Number.isFinite(row.id) ? String(row.id) : "";

  if (uuid) {
    for (const key of buildSnapshotKeysFromIdentifier(uuid)) {
      keys.add(key);
    }
  }

  if (code) {
    for (const key of buildSnapshotKeysFromIdentifier(code)) {
      keys.add(key);
    }
  }

  if (numericId) {
    for (const key of buildSnapshotKeysFromIdentifier(numericId)) {
      keys.add(key);
    }
  }

  return [...keys];
}

function persistApartmentSnapshot(row: ApartmentRow | null): void {
  if (typeof window === "undefined" || !row) return;

  const payload = JSON.stringify(row);
  for (const key of buildSnapshotKeysFromApartment(row)) {
    writeSnapshotValue(`${APARTMENT_VIEW_SNAPSHOT_PREFIX}${key}`, payload);
  }
}

function serializeApartmentDetailsState(state: ApartmentDetailsState): SerializedApartmentDetailsState {
  return {
    apartment: state.apartment,
    attachments: state.attachments,
    assignmentHistories: state.assignmentHistories,
    sales: state.sales,
    rentals: state.rentals,
    customers: [...state.customersById.values()],
    installments: [...state.installmentsBySaleUuid.entries()].map(([saleUuid, rows]) => ({ saleUuid, rows })),
  };
}

function persistApartmentDetailsSnapshot(state: ApartmentDetailsState | null): void {
  if (typeof window === "undefined" || !state?.apartment) return;

  const payload = JSON.stringify(serializeApartmentDetailsState(state));
  for (const key of buildSnapshotKeysFromApartment(state.apartment)) {
    writeSnapshotValue(`${APARTMENT_DETAILS_SNAPSHOT_PREFIX}${key}`, payload);
  }
}

function toApartmentDetailsState(snapshot: SerializedApartmentDetailsState): ApartmentDetailsState {
  const customersById = new Map<number, CustomerRow>();
  const installmentsBySaleUuid = new Map<string, InstallmentRow[]>();

  for (const customer of Array.isArray(snapshot.customers) ? snapshot.customers : []) {
    const customerId = Number(customer?.id ?? 0);
    if (customerId > 0) {
      customersById.set(customerId, customer);
    }
  }

  for (const entry of Array.isArray(snapshot.installments) ? snapshot.installments : []) {
    const saleUuid = String(entry?.saleUuid ?? "").trim();
    if (!saleUuid) continue;
    installmentsBySaleUuid.set(saleUuid, Array.isArray(entry?.rows) ? entry.rows : []);
  }

  return {
    apartment: snapshot.apartment ?? null,
    attachments: Array.isArray(snapshot.attachments) ? snapshot.attachments : [],
    assignmentHistories: Array.isArray(snapshot.assignmentHistories) ? snapshot.assignmentHistories : [],
    sales: Array.isArray(snapshot.sales) ? snapshot.sales : [],
    rentals: Array.isArray(snapshot.rentals) ? snapshot.rentals : [],
    customersById,
    installmentsBySaleUuid,
  };
}

function readApartmentDetailsSnapshot(identifier: string): ApartmentDetailsState | null {
  if (typeof window === "undefined") return null;

  for (const key of buildSnapshotKeysFromIdentifier(identifier)) {
    const snapshotKey = `${APARTMENT_DETAILS_SNAPSHOT_PREFIX}${key}`;
    const raw = readSnapshotValue(snapshotKey);
    if (!raw) continue;

    try {
      const parsed = JSON.parse(raw) as SerializedApartmentDetailsState;
      const apartment = parsed?.apartment;
      if (!apartment) {
        removeSnapshotValue(snapshotKey);
        continue;
      }

      const apartmentUuid = String(apartment.uuid ?? "").trim().toLowerCase();
      const apartmentCode = String(apartment.apartment_code ?? "").trim().toLowerCase();
      const apartmentId = typeof apartment.id === "number" ? apartment.id : Number(apartment.id ?? 0);
      const normalizedIdentifier = String(identifier ?? "").trim().toLowerCase();

      if (
        apartmentUuid === normalizedIdentifier ||
        apartmentCode === normalizedIdentifier ||
        (Number.isFinite(apartmentId) && apartmentId > 0 && String(apartmentId) === normalizedIdentifier)
      ) {
        return toApartmentDetailsState(parsed);
      }
    } catch {
      removeSnapshotValue(snapshotKey);
    }
  }

  return null;
}

function resolvePreferredState(
  current: ApartmentDetailsState,
  next: ApartmentDetailsState,
  snapshot?: ApartmentDetailsState | null,
): ApartmentDetailsState {
  if (next.apartment) return next;
  if (snapshot?.apartment) return snapshot;
  if (current.apartment) return current;
  return next;
}

function hasRelatedApartmentData(state: ApartmentDetailsState): boolean {
  return (
    state.attachments.length > 0 ||
    state.assignmentHistories.length > 0 ||
    state.sales.length > 0 ||
    state.rentals.length > 0
  );
}

function hydrateStateFromSnapshot(
  localState: ApartmentDetailsState,
  snapshotState: ApartmentDetailsState | null,
): ApartmentDetailsState {
  if (!snapshotState?.apartment || !localState.apartment) {
    return localState;
  }

  if (String(snapshotState.apartment.uuid ?? "").trim() !== String(localState.apartment.uuid ?? "").trim()) {
    return localState;
  }

  if (hasRelatedApartmentData(localState)) {
    return localState;
  }

  return {
    ...snapshotState,
    apartment: localState.apartment,
  };
}

function rememberApartmentDetailsState(state: ApartmentDetailsState | null): void {
  if (!state?.apartment) return;
  persistApartmentSnapshot(state.apartment);
  persistApartmentDetailsSnapshot(state);
}

function readApartmentSnapshot(identifier: string): ApartmentRow | null {
  if (typeof window === "undefined") return null;

  for (const key of buildSnapshotKeysFromIdentifier(identifier)) {
    const snapshotKey = `${APARTMENT_VIEW_SNAPSHOT_PREFIX}${key}`;
    const raw = readSnapshotValue(snapshotKey);
    if (!raw) continue;

    try {
      const parsed = JSON.parse(raw) as ApartmentRow;
      const uuid = String(parsed?.uuid ?? "").trim().toLowerCase();
      const code = String(parsed?.apartment_code ?? "").trim().toLowerCase();
      const numericId = typeof parsed?.id === "number" ? parsed.id : Number(parsed?.id ?? 0);
      const normalizedIdentifier = String(identifier ?? "").trim().toLowerCase();

      if (
        uuid === normalizedIdentifier ||
        code === normalizedIdentifier ||
        (Number.isFinite(numericId) && numericId > 0 && String(numericId) === normalizedIdentifier)
      ) {
        return parsed;
      }
    } catch {
      removeSnapshotValue(snapshotKey);
    }
  }

  return null;
}

const isOnline = () => typeof navigator !== "undefined" && navigator.onLine;

async function listApartmentSalesForUuid(apartment: ApartmentRow): Promise<ApartmentSaleRow[]> {
  const apartmentUuid = String(apartment.uuid ?? "").trim();
  const apartmentId = Number(apartment.id ?? 0);

  const salesByUuid = apartmentUuid
    ? await db.apartment_sales
        .filter((row) => String(row.apartment_uuid ?? "").trim() === apartmentUuid)
        .toArray()
    : [];

  const salesById =
    apartmentId > 0
      ? await db.apartment_sales.where("apartment_id").equals(apartmentId).toArray()
      : [];

  const currentOwnerSales: ApartmentSaleRow[] = [];
  const currentOwnerSaleUuid = String(apartment.current_owner_sale_uuid ?? "").trim();
  if (currentOwnerSaleUuid) {
    const sale = await db.apartment_sales.get(currentOwnerSaleUuid);
    if (sale) {
      currentOwnerSales.push(sale);
    }
  }

  const currentOwnerSaleId = Number(apartment.current_owner_sale_id ?? 0);
  if (currentOwnerSaleId > 0) {
    const saleById =
      (await db.apartment_sales.filter((row) => Number(row.id ?? 0) === currentOwnerSaleId).first()) ?? null;
    if (saleById) {
      currentOwnerSales.push(saleById);
    }
  }

  const chainedSales = new Map<string, ApartmentSaleRow>();
  const queue = dedupeByUuid([...salesByUuid, ...salesById, ...currentOwnerSales]).filter((sale) => Boolean(sale?.uuid));

  while (queue.length > 0) {
    const sale = queue.shift();
    if (!sale?.uuid || chainedSales.has(sale.uuid)) continue;

    chainedSales.set(sale.uuid, sale);

    const previousSaleUuid = String(sale.previous_sale_uuid ?? "").trim();
    if (previousSaleUuid && !chainedSales.has(previousSaleUuid)) {
      const previousSale = await db.apartment_sales.get(previousSaleUuid);
      if (previousSale) {
        queue.push(previousSale);
      }
    }

    const previousSaleId = Number(sale.previous_sale_id ?? 0);
    if (previousSaleId > 0) {
      const previousSaleById =
        (await db.apartment_sales.filter((row) => Number(row.id ?? 0) === previousSaleId).first()) ?? null;
      if (previousSaleById && !chainedSales.has(previousSaleById.uuid)) {
        queue.push(previousSaleById);
      }
    }
  }

  return [...chainedSales.values()].sort(
    (left, right) => Number(right.sale_date ?? 0) - Number(left.sale_date ?? 0)
  );
}

function matchesApartmentDocument(document: SystemDocumentRow, apartment: ApartmentRow): boolean {
  const documentReferenceId = Number(document.reference_id ?? 0);
  const documentReferenceUuid = String(document.reference_uuid ?? "").trim();
  const apartmentId = Number(apartment.id ?? 0);
  const apartmentUuid = String(apartment.uuid ?? "").trim();

  return (
    (apartmentId > 0 && documentReferenceId === apartmentId) ||
    (apartmentUuid !== "" && documentReferenceUuid === apartmentUuid)
  );
}

async function loadApartmentAttachments(apartment: ApartmentRow): Promise<SystemDocumentRow[]> {
  const localAttachments = await documentsListByReferenceLocal({
    module: "apartment",
    referenceId: apartment.id,
    referenceUuid: apartment.uuid,
  });

  if (localAttachments.length > 0 || !isOnline()) {
    return localAttachments;
  }

  try {
    const remotePage = await documentsList({ module: "apartment", page: 1, perPage: 1000 });
    const matchingRemoteRows = remotePage.items
      .filter((row) => matchesApartmentDocument(row, apartment))
      .sort((left, right) => Date.parse(right.created_at ?? "") - Date.parse(left.created_at ?? ""));

    if (matchingRemoteRows.length > 0) {
      return matchingRemoteRows;
    }
  } catch {
    // Keep the local fallback below.
  }

  return documentsListByReferenceLocal({
    module: "apartment",
    referenceId: apartment.id,
    referenceUuid: apartment.uuid,
  });
}

async function findApartmentInLocalCache(identifier: string): Promise<ApartmentRow | null> {
  const raw = String(identifier ?? "").trim();
  if (!raw) return null;

  let normalized = raw;
  try {
    normalized = decodeURIComponent(raw).trim();
  } catch {
    normalized = raw;
  }

  const directMatch = await db.apartments.get(normalized);
  if (directMatch) {
    return directMatch;
  }

  const normalizedLower = normalized.toLowerCase();
  const numericId = Number(normalized);

  return (
    (await db.apartments
      .filter((row) => {
        const apartmentUuid = String(row.uuid ?? "").trim().toLowerCase();
        const apartmentCode = String(row.apartment_code ?? "").trim().toLowerCase();
        const apartmentId = Number(row.id ?? 0);

        return (
          apartmentUuid === normalizedLower ||
          apartmentCode === normalizedLower ||
          (Number.isFinite(numericId) && numericId > 0 && apartmentId === numericId)
        );
      })
      .first()) ?? null
  );
}

async function loadApartmentDetails(uuid: string): Promise<ApartmentDetailsState> {
  
  const apartment = await findApartmentInLocalCache(uuid);
  const snapshotState = apartment ? null : readApartmentDetailsSnapshot(uuid);
  const snapshotApartment = apartment ? null : readApartmentSnapshot(uuid);
  const resolvedApartment = apartment ?? snapshotApartment ?? snapshotState?.apartment ?? null;
  if (!resolvedApartment) {
    return snapshotState ?? createEmptyApartmentDetailsState();
  }

  persistApartmentSnapshot(resolvedApartment);
  await db.apartments.put(resolvedApartment).catch(() => undefined);

  const [attachments, assignmentHistories, sales, rentalsByApartmentId, allCustomers, allInstallments] = await Promise.all([
    loadApartmentAttachments(resolvedApartment),
    apartmentAssignmentHistoriesListLocal({
      apartmentUuid: resolvedApartment.uuid,
      apartmentId: resolvedApartment.id,
    }),
    listApartmentSalesForUuid(resolvedApartment),
    db.rentals.where("apartment_id").equals(resolvedApartment.id).toArray(),
    db.customers.toArray(),
    db.installments.toArray(),
  ]);
  const rentals = dedupeByUuid(rentalsByApartmentId).sort(
    (left, right) => Number(right.contract_start ?? 0) - Number(left.contract_start ?? 0)
  );

  const relatedCustomerIds = new Set<number>();
  sales.forEach((sale) => {
    if (Number(sale.customer_id) > 0) relatedCustomerIds.add(Number(sale.customer_id));
  });
  rentals.forEach((rental) => {
    if (Number(rental.tenant_id) > 0) relatedCustomerIds.add(Number(rental.tenant_id));
  });

  const customersById = new Map<number, CustomerRow>();
  allCustomers.forEach((customer) => {
    const id = Number(customer.id ?? 0);
    if (id > 0 && relatedCustomerIds.has(id)) {
      customersById.set(id, customer);
    }
  });

  const installmentsBySaleUuid = new Map<string, InstallmentRow[]>();
  sales.forEach((sale) => {
    const related = allInstallments
      .filter(
        (installment) =>
          String(installment.sale_uuid ?? "") === sale.uuid ||
          (typeof sale.id === "number" && sale.id > 0 && Number(installment.apartment_sale_id) === Number(sale.id))
      )
      .sort((left, right) => Number(left.installment_no ?? 0) - Number(right.installment_no ?? 0));

    installmentsBySaleUuid.set(sale.uuid, related);
  });

  const localState: ApartmentDetailsState = {
    apartment: resolvedApartment,
    attachments,
    assignmentHistories,
    sales,
    rentals,
    customersById,
    installmentsBySaleUuid,
  };

  const hydratedState = hydrateStateFromSnapshot(localState, snapshotState);
  rememberApartmentDetailsState(hydratedState);
  return hydratedState;
}

export default function ApartmentDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const canUpdate = hasAnyRole(user?.roles ?? [], "Admin") || Boolean(user?.permissions?.includes("apartments.update"));
  const uuid = useMemo(() => {
    const raw = Array.isArray(params?.uuid) ? params.uuid[0] : params?.uuid;
    return String(raw ?? "").trim();
  }, [params]);

  const initialSnapshotState = useMemo(() => {
    if (!uuid) return createEmptyApartmentDetailsState();

    const detailsSnapshot = readApartmentDetailsSnapshot(uuid);
    if (detailsSnapshot?.apartment) {
      return detailsSnapshot;
    }

    const apartmentSnapshot = readApartmentSnapshot(uuid);
    if (apartmentSnapshot) {
      return {
        ...createEmptyApartmentDetailsState(),
        apartment: apartmentSnapshot,
      };
    }

    return createEmptyApartmentDetailsState();
  }, [uuid]);
  const [loading, setLoading] = useState(!initialSnapshotState.apartment);
  const [state, setState] = useState<ApartmentDetailsState>(initialSnapshotState);
  const [previewRow, setPreviewRow] = useState<SystemDocumentRow | null>(null);
  const latestResolvedApartmentRef = useRef<ApartmentRow | null>(initialSnapshotState.apartment);
  const lastResolvedStateRef = useRef<ApartmentDetailsState | null>(
    initialSnapshotState.apartment ? initialSnapshotState : null
  );
  const refreshPromiseRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (state.apartment) {
      latestResolvedApartmentRef.current = state.apartment;
      lastResolvedStateRef.current = state;
      rememberApartmentDetailsState(state);
    }
  }, [state]);

  const loadLocalOnly = useCallback(async () => {
    if (!uuid) return;

    const lookupIdentifier =
      latestResolvedApartmentRef.current?.uuid ||
      readApartmentDetailsSnapshot(uuid)?.apartment?.uuid ||
      readApartmentSnapshot(uuid)?.uuid ||
      uuid;

    const localState = await loadApartmentDetails(lookupIdentifier);
    const snapshotState = readApartmentDetailsSnapshot(lookupIdentifier) ?? readApartmentDetailsSnapshot(uuid);
    setState((current) => {
      const resolved = resolvePreferredState(current, localState, snapshotState);
      if (resolved.apartment) return resolved;
      return current.apartment ? current : lastResolvedStateRef.current ?? resolved;
    });
    setLoading(false);
  }, [uuid]);

  const refresh = useCallback(async () => {
    if (!uuid) return;

    if (refreshPromiseRef.current) {
      await refreshPromiseRef.current;
      return;
    }

    const refreshTask = (async () => {
      const hasResolvedState = Boolean(lastResolvedStateRef.current?.apartment);
      setLoading(!hasResolvedState);

      try {
        const lookupIdentifier =
          latestResolvedApartmentRef.current?.uuid ||
          readApartmentDetailsSnapshot(uuid)?.apartment?.uuid ||
          readApartmentSnapshot(uuid)?.uuid ||
          uuid;

        const localFirst = await loadApartmentDetails(lookupIdentifier);
        const cachedBeforeRefresh = readApartmentDetailsSnapshot(lookupIdentifier) ?? readApartmentDetailsSnapshot(uuid);
        setState((current) => {
          const resolved = resolvePreferredState(current, localFirst, cachedBeforeRefresh);
          if (resolved.apartment) return resolved;
          return current.apartment ? current : lastResolvedStateRef.current ?? resolved;
        });

        const apartmentUuidToSync =
          localFirst.apartment?.uuid ||
          latestResolvedApartmentRef.current?.uuid ||
          cachedBeforeRefresh?.apartment?.uuid ||
          readApartmentSnapshot(uuid)?.uuid ||
          uuid;

        const refreshResults = await Promise.allSettled([
          apartmentPullByUuidToLocal(apartmentUuidToSync, { silent: true }),
          apartmentSalePullToLocal({
            apartmentUuid: apartmentUuidToSync,
            apartmentId: localFirst.apartment?.id ?? latestResolvedApartmentRef.current?.id ?? null,
            forceFull: true,
            silent: true,
          }),
          rentalsPullToLocal(),
          apartmentAssignmentHistoriesPullToLocal({
            apartmentUuid: apartmentUuidToSync,
            apartmentId: localFirst.apartment?.id ?? latestResolvedApartmentRef.current?.id ?? null,
            silent: true,
          }),
          documentsList({ module: "apartment", page: 1, perPage: 300 }),
        ]);

        const pulledApartment =
          refreshResults[0]?.status === "fulfilled" ? refreshResults[0].value : null;

        let hydrated = await loadApartmentDetails(lookupIdentifier);
        if (!hydrated.apartment && pulledApartment?.uuid) {
          hydrated = await loadApartmentDetails(pulledApartment.uuid);
        }

        const cachedAfterRefresh =
          readApartmentDetailsSnapshot(pulledApartment?.uuid ?? lookupIdentifier) ?? readApartmentDetailsSnapshot(uuid);
        if (!hydrated.apartment && pulledApartment) {
          hydrated = hydrateStateFromSnapshot(
            {
              ...createEmptyApartmentDetailsState(),
              apartment: pulledApartment,
            },
            cachedAfterRefresh
          );
          rememberApartmentDetailsState(hydrated);
        }

        setState((current) => {
          const resolved = resolvePreferredState(current, hydrated, cachedAfterRefresh);
          if (resolved.apartment) return resolved;
          return current.apartment ? current : lastResolvedStateRef.current ?? resolved;
        });
      } finally {
        setLoading(false);
        refreshPromiseRef.current = null;
      }
    })();

    refreshPromiseRef.current = refreshTask;
    await refreshTask;
  }, [uuid]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const reload = () => {
      void loadLocalOnly();
    };

    const unsubscribeApartments = subscribeAppEvent("apartments:changed", reload);
    const unsubscribeDocuments = subscribeAppEvent("documents:changed", reload);
    const unsubscribeSync = subscribeAppEvent("sync:complete", reload);
    const unsubscribeRentals = subscribeAppEvent("rentals:changed", reload);
    const unsubscribeApartmentSales = subscribeAppEvent("apartment_sales:changed", reload);
    const unsubscribeInstallments = subscribeAppEvent("installments:changed", reload);
    const unsubscribeAssignmentHistory = subscribeAppEvent("apartment_assignment_histories:changed", reload);

    return () => {
      unsubscribeApartments();
      unsubscribeDocuments();
      unsubscribeSync();
      unsubscribeRentals();
      unsubscribeApartmentSales();
      unsubscribeInstallments();
      unsubscribeAssignmentHistory();
    };
  }, [loadLocalOnly]);

  const handleDeleteAttachment = useCallback(async (row: SystemDocumentRow) => {
    if (!window.confirm(tr(`Delete document ${row.file_name}?`))) {
      return;
    }

    try {
      await documentDelete(row.id);
      notifySuccess(tr("Document deleted."));
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Failed to delete document."));
    }
  }, [tr]);

  const resolvedState = state.apartment ? state : lastResolvedStateRef.current ?? state;
  const apartment = resolvedState.apartment;
  const salesCount = resolvedState.sales.length;
  const rentalsCount = resolvedState.rentals.length;
  const attachmentCount = resolvedState.attachments.length;
  const orderedSales = useMemo(
    () =>
      [...resolvedState.sales].sort((left, right) => {
        const rightSequence = saleOwnershipSequence(right);
        const leftSequence = saleOwnershipSequence(left);

        if (rightSequence !== leftSequence) {
          return rightSequence - leftSequence;
        }

        return saleOwnershipTimestamp(right) - saleOwnershipTimestamp(left);
      }),
    [resolvedState.sales]
  );
  const currentOwnerSale = useMemo(() => {
    const linkedCurrentOwnerSale = orderedSales.find((sale) => isCurrentOwnerSale(apartment, sale));
    if (linkedCurrentOwnerSale) {
      return linkedCurrentOwnerSale;
    }

    return orderedSales.find((sale) => String(sale.deed_status ?? "").trim().toLowerCase() === "issued") ?? null;
  }, [apartment, orderedSales]);
  const currentOwnerName =
    apartment?.current_owner_customer_name ||
    (currentOwnerSale
      ? tr(
          resolvedState.customersById.get(Number(currentOwnerSale.customer_id ?? 0))?.name ||
            `Customer #${currentOwnerSale.customer_id}`
        )
      : tr("No deed-issued owner"));
  const timelineEntries = useMemo<ApartmentTimelineEntry[]>(() => {
    const entries: ApartmentTimelineEntry[] = [];

    if (apartment) {
      entries.push({
        id: `apartment-${apartment.uuid}`,
        timestamp: Number(apartment.updated_at ?? 0),
        badge: "Profile",
        title: "Apartment profile updated",
        detail: `${apartment.apartment_code} is available offline with its latest local changes.`,
        color: "slate",
      });
    }

    resolvedState.attachments.forEach((document, index) => {
      const attachmentTimestamp =
        Date.parse(String(document.created_at ?? "")) ||
        Number((document as SystemDocumentRow & { updated_at?: number | null }).updated_at ?? 0) ||
        0;

      entries.push({
        id: `attachment-${document.id}-${index}`,
        timestamp: attachmentTimestamp,
        badge: "Attachment",
        title: document.file_name || "Apartment document added",
        detail: `${document.document_type_label || humanize(document.document_type)} attached to this apartment record.`,
        color: "blue",
      });
    });

    resolvedState.assignmentHistories.forEach((history) => {
      entries.push({
        id: `assignment-${history.uuid}`,
        timestamp: Number(history.assigned_at ?? history.updated_at ?? 0),
        badge: "Assignment",
        title: `${humanize(history.change_type)} township assignment`,
        detail: buildAssignmentDetail(history),
        color: assignmentColor(history.change_type),
      });
    });

    orderedSales.forEach((sale) => {
      const customer = resolvedState.customersById.get(Number(sale.customer_id));
      const customerLabel = customer?.name || `Customer #${sale.customer_id}`;
      const netPrice = Number(sale.net_price ?? Number(sale.total_price || 0) - Number(sale.discount || 0));
      const ownershipLabel = saleOwnershipLabel(sale);

      entries.push({
        id: `sale-${sale.uuid}`,
        timestamp: saleOwnershipTimestamp(sale),
        badge: "Sale",
        title: `${ownershipLabel} to ${customerLabel}`,
        detail: `${sale.sale_id || sale.uuid.slice(0, 8).toUpperCase()} • ${formatMoney(netPrice)} • ${humanize(sale.status)}`,
        href: `/apartment-sale-financial?uuid=${encodeURIComponent(sale.uuid)}`,
        color: "emerald",
      });
    });

    resolvedState.rentals.forEach((rental) => {
      const tenant = resolvedState.customersById.get(Number(rental.tenant_id));

      entries.push({
        id: `rental-${rental.uuid}`,
        timestamp: Number(rental.contract_start ?? rental.updated_at ?? 0),
        badge: "Rental",
        title: `Rented to ${tenant?.name || rental.tenant_name || `Tenant #${rental.tenant_id}`}`,
        detail: `${rental.rental_id || rental.uuid.slice(0, 8).toUpperCase()} • ${formatMoney(rental.monthly_rent)} monthly • ${humanize(rental.status)}`,
        href: "/rentals",
        color: "amber",
      });
    });

    return entries
      .filter((entry) => entry.timestamp > 0)
      .sort((left, right) => right.timestamp - left.timestamp);
  }, [
    apartment,
    resolvedState.assignmentHistories,
    resolvedState.attachments,
    resolvedState.customersById,
    resolvedState.rentals,
    orderedSales,
  ]);

  return (
    <RequirePermission permission={["apartments.view", "apartments.update"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader
          title={apartment ? `${apartment.apartment_code} ${tr("Apartment Profile")}` : tr("Apartment Profile")}
          subtitle={tr("Offline-first apartment history, attachments, and related sale/rental activity")}
        >
          <button
            type="button"
            onClick={() => router.push("/apartments")}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
          >
            <ArrowLeft size={16} />
            {tr("Back to Apartments")}
          </button>
        </PageHeader>
        {apartment?.id && apartment.project_id && <div className="mb-4"><AccountingRequestLauncher kind="apartment_cost" source={{ apartment_id: apartment.id, project_id: apartment.project_id, ...(apartment.township_id ? { township_id: apartment.township_id } : {}) }} sourceLabel={apartment.apartment_code} /></div>}

        {!loading && !apartment ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a] dark:text-slate-400">
            <div className="space-y-3">
              <p>{tr("This apartment is not in the local cache yet.")}</p>
              <p className="text-sm">
                {tr("If this is the first time you opened it on this device, use the button below so we can fetch it from the server and store it for offline use.")}
              </p>
              <button
                type="button"
                onClick={() => {
                  void refresh();
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
              >
                {tr("Refresh Apartment Cache")}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
              <div className="grid gap-4 md:grid-cols-2">
                <SummaryCard
                  icon={<MapPin className="h-4 w-4" />}
                  label="Project / Township"
                  value={apartment?.project_name || tr("Unassigned")}
                  hint={
                    apartment?.township_name
                      ? `${apartment.township_name}${apartment.township_location ? ` • ${apartment.township_location}` : ""}`
                      : apartment?.project_location || undefined
                  }
                />
                <SummaryCard
                  icon={<UserRound className="h-4 w-4" />}
                  label="Current Owner"
                  value={currentOwnerName}
                  hint={
                    currentOwnerSale
                      ? `${tr(saleOwnershipLabel(currentOwnerSale))} | ${currentOwnerSale.sale_id || currentOwnerSale.uuid.slice(0, 8).toUpperCase()}`
                      : tr("No deed-issued owner yet")
                  }
                />
              </div>

              {apartment ? (
                <div className="mt-5 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <Badge color={statusColor[String(apartment.status ?? "").trim().toLowerCase()] ?? "slate"}>
                        {tr(humanize(apartment.status))}
                      </Badge>
                      <Badge color={String(apartment.usage_type ?? "").trim().toLowerCase() === "commercial" ? "purple" : "blue"}>
                        {tr(humanize(apartment.usage_type))}
                      </Badge>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      <InfoRow label="Apartment Code" value={apartment.apartment_code} />
                      <InfoRow label="Project" value={apartment.project_name || "-"} />
                      <InfoRow
                        label="Township"
                        value={
                          apartment.township_name
                            ? `${apartment.township_name}${apartment.township_code ? ` (${apartment.township_code})` : ""}`
                            : "-"
                        }
                      />
                      <InfoRow label="Building Number" value={apartment.block_number || "-"} />
                      <InfoRow label="Unit Number" value={apartment.unit_number || "-"} />
                      <InfoRow label="Floor Number" value={apartment.floor_number || "-"} />
                      <InfoRow label="Area (sqm)" value={String(apartment.area_sqm ?? 0)} />
                      <InfoRow label="Balcony" value={apartment.balcony ? "Yes" : "No"} />
                      <InfoRow label="Bedrooms" value={String(apartment.bedrooms ?? 0)} />
                      <InfoRow label="Halls" value={String(apartment.halls ?? 0)} />
                      <InfoRow label="Bathrooms" value={String(apartment.bathrooms ?? 0)} />
                      <InfoRow label="Kitchens" value={String(apartment.kitchens ?? 0)} />
                      <InfoRow label="Shape" value={apartment.apartment_shape || "-"} />
                      <InfoRow label="Corridor" value={apartment.corridor || "-"} />
                      <InfoRow label="North Boundary" value={apartment.north_boundary || "-"} />
                      <InfoRow label="South Boundary" value={apartment.south_boundary || "-"} />
                      <InfoRow label="East Boundary" value={apartment.east_boundary || "-"} />
                      <InfoRow label="West Boundary" value={apartment.west_boundary || "-"} />
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Apartment History Summary")}</div>
                    <div className="mt-3 space-y-3">
                      <HistoryStat label="Current Owner" value={currentOwnerName} />
                      <HistoryStat label="Ownership Cycles" value={String(orderedSales.length)} />
                      <HistoryStat
                        label="Current Owner Sale"
                        value={currentOwnerSale ? currentOwnerSale.sale_id || currentOwnerSale.uuid.slice(0, 8).toUpperCase() : "-"}
                      />
                      <HistoryStat label="Township Assignments" value={String(resolvedState.assignmentHistories.length)} />
                      <HistoryStat label="Sales on Record" value={String(salesCount)} />
                      <HistoryStat label="Rental Contracts" value={String(rentalsCount)} />
                      <HistoryStat label="Total Price" value={formatMoney(apartment.total_price)} />
                      <HistoryStat label="Last Local Update" value={formatDate(apartment.updated_at)} />
                    </div>
                    {String(apartment.additional_info ?? "").trim() ? (
                      <div className="mt-4 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600 dark:border-[#2a2a3e] dark:bg-[#12121a] dark:text-slate-300">
                        {apartment.additional_info}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </section>

            <section className="grid gap-6 xl:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{tr("Sale and Ownership History")}</h2>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      {tr("Every sale cycle for this apartment, including primary sale, resale transfers, deed state, and payment progress.")}
                    </p>
                  </div>
                  <Badge color="emerald">{tr(`${salesCount} Sale${salesCount === 1 ? "" : "s"}`)}</Badge>
                </div>

                <div className="space-y-4">
                  {orderedSales.length === 0 ? (
                    <EmptyHistoryCard
                      icon={<ScrollText className="h-4 w-4" />}
                      text="No apartment sales are linked to this apartment yet."
                    />
                  ) : (
                    orderedSales.map((sale) => {
                      const customer = resolvedState.customersById.get(Number(sale.customer_id));
                      const installments = resolvedState.installmentsBySaleUuid.get(sale.uuid) ?? [];
                      const paidTotal = installments.reduce((total, row) => total + Number(row.paid_amount || 0), 0);
                      const netPrice = Number(sale.net_price ?? Number(sale.total_price || 0) - Number(sale.discount || 0));
                      const remaining = Math.max(0, netPrice - paidTotal);
                      const sellerLabel = saleSellerLabel(sale, resolvedState.customersById);
                      const currentOwnerRecord = isCurrentOwnerSale(apartment, sale);

                      return (
                        <div
                          key={sale.uuid}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <UserRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {tr(customer?.name || `Customer #${sale.customer_id}`)}
                                </div>
                              </div>
                              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                {tr("Sale ID")} {sale.sale_id || sale.uuid.slice(0, 8).toUpperCase()}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Badge color={sale.sale_kind === "resale" ? "purple" : "blue"}>
                                {tr(saleOwnershipLabel(sale))}
                              </Badge>
                              {currentOwnerRecord ? <Badge color="emerald">{tr("Current Owner")}</Badge> : null}
                              <Badge color={statusColor[String(sale.status ?? "").trim().toLowerCase()] ?? "slate"}>
                                {tr(humanize(sale.status))}
                              </Badge>
                              <Badge color={statusColor[String(sale.deed_status ?? "").trim().toLowerCase()] ?? "slate"}>
                                {tr(humanize(sale.deed_status || "not_issued"))}
                              </Badge>
                            </div>
                          </div>

                          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            <InfoRow label="Ownership Cycle" value={saleOwnershipLabel(sale)} compact />
                            <InfoRow label="Sale Date" value={formatDate(sale.sale_date)} compact />
                            <InfoRow label="Payment Type" value={tr(humanize(sale.payment_type))} compact />
                            <InfoRow label="Seller" value={sellerLabel} compact />
                            <InfoRow label="Net Price" value={formatMoney(netPrice)} compact />
                            <InfoRow label="Paid Total" value={formatMoney(paidTotal)} compact />
                            <InfoRow label="Remaining" value={formatMoney(remaining)} compact />
                            <InfoRow label="Owner Since" value={formatDate(sale.ownership_started_at ?? sale.deed_issued_at)} compact />
                            <InfoRow
                              label="Owner Until"
                              value={currentOwnerRecord ? "Current owner" : formatDate(sale.ownership_ended_at)}
                              compact
                            />
                            <InfoRow label="Installments" value={String(installments.length)} compact />
                          </div>

                          <div className="mt-4 flex flex-wrap gap-3">
                            <Link
                              href={`/apartment-sales/${sale.uuid}/history`}
                              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-white dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#12121a]"
                            >
                              {tr("Open Sale History")}
                            </Link>
                            <Link
                              href={`/apartment-sales/${sale.uuid}/financial`}
                              className="rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-medium text-blue-700 transition hover:bg-blue-50 dark:border-blue-500/30 dark:text-blue-300 dark:hover:bg-blue-500/10"
                            >
                              {tr("Open Financial View")}
                            </Link>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
                <div className="mb-4 flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{tr("Rental History")}</h2>
                    <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                      {tr("Every rental contract we have cached for this apartment, ready for offline review.")}
                    </p>
                  </div>
                  <Badge color="amber">{tr(`${rentalsCount} Rental${rentalsCount === 1 ? "" : "s"}`)}</Badge>
                </div>

                <div className="space-y-4">
                  {resolvedState.rentals.length === 0 ? (
                    <EmptyHistoryCard
                      icon={<Building2 className="h-4 w-4" />}
                      text="No rental contracts are linked to this apartment yet."
                    />
                  ) : (
                    resolvedState.rentals.map((rental) => {
                      const tenant = resolvedState.customersById.get(Number(rental.tenant_id));

                      return (
                        <div
                          key={rental.uuid}
                          className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <UserRound className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                <div className="text-sm font-semibold text-slate-900 dark:text-white">
                                  {tr(tenant?.name || rental.tenant_name || `Tenant #${rental.tenant_id}`)}
                                </div>
                              </div>
                              <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                {tr("Rental ID")} {rental.rental_id || rental.uuid.slice(0, 8).toUpperCase()}
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Badge color={statusColor[String(rental.status ?? "").trim().toLowerCase()] ?? "slate"}>
                                {tr(humanize(rental.status))}
                              </Badge>
                              <Badge color={statusColor[String(rental.key_handover_status ?? "").trim().toLowerCase()] ?? "slate"}>
                                {tr(humanize(rental.key_handover_status))}
                              </Badge>
                            </div>
                          </div>

                          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            <InfoRow label="Contract Start" value={formatDate(rental.contract_start)} compact />
                            <InfoRow label="Contract End" value={formatDate(rental.contract_end)} compact />
                            <InfoRow label="Monthly Rent" value={formatMoney(rental.monthly_rent)} compact />
                            <InfoRow label="Advance Months" value={String(rental.advance_months || 0)} compact />
                            <InfoRow label="Advance Paid" value={formatMoney(rental.advance_paid_amount)} compact />
                            <InfoRow label="Remaining Advance" value={formatMoney(rental.advance_remaining_amount)} compact />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{tr("Apartment Attachments")}</h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {tr("Preview and download the apartment files that were attached during create or update.")}
                  </p>
                </div>
                <Badge color="blue">{tr(`${attachmentCount} File${attachmentCount === 1 ? "" : "s"}`)}</Badge>
              </div>

              <DocumentsTable
                rows={resolvedState.attachments}
                loading={loading}
                onPreview={setPreviewRow}
                onDelete={canUpdate ? handleDeleteAttachment : undefined}
              />
            </section>
          </div>
        )}
      </div>

      <DocumentPreviewModal row={previewRow} onClose={() => setPreviewRow(null)} />
    </RequirePermission>
  );
}

function SummaryCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint?: string;
}) {
  const { tr } = useLanguage();
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
        {icon}
        {tr(label)}
      </div>
      <div className="mt-3 text-lg font-semibold text-slate-900 dark:text-white">{tr(value)}</div>
      {hint ? <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{tr(hint)}</div> : null}
    </div>
  );
}

function InfoRow({
  label,
  value,
  compact = false,
}: {
  label: string;
  value: string;
  compact?: boolean;
}) {
  const { tr } = useLanguage();
  return (
    <div className={compact ? "rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-[#2a2a3e] dark:bg-[#12121a]" : ""}>
      <div className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">{tr(label)}</div>
      <div className="mt-1 text-sm font-medium text-slate-900 dark:text-white">{tr(value)}</div>
    </div>
  );
}

function HistoryStat({ label, value }: { label: string; value: string }) {
  const { tr } = useLanguage();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-2 text-sm last:border-b-0 dark:border-[#2a2a3e]">
      <span className="text-slate-500 dark:text-slate-400">{tr(label)}</span>
      <span className="font-semibold text-slate-900 dark:text-white">{tr(value)}</span>
    </div>
  );
}

function EmptyHistoryCard({ icon, text }: { icon: ReactNode; text: string }) {
  const { tr } = useLanguage();
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-sm text-slate-500 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-slate-400">
      <div className="mb-2 flex items-center gap-2">
        {icon}
        <span className="font-medium">{tr("History")}</span>
      </div>
      {tr(text)}
    </div>
  );
}
