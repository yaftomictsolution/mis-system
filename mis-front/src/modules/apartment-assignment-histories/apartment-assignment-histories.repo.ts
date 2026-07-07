"use client";

import { db, type ApartmentAssignmentHistoryRow } from "@/db/localDB";
import { emitAppEvent } from "@/lib/appEvents";
import { api } from "@/lib/api";
import { getOfflineModuleRetentionDays } from "@/modules/offline-policy/offline-policy.repo";

const RETENTION_DAYS = 365;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const CURSOR_KEY = "apartment_assignment_histories_sync_cursor";
const CLEANUP_KEY = "apartment_assignment_histories_last_cleanup_ms";
const PULL_PAGE_SIZE = 200;

type Obj = Record<string, unknown>;

const isOnline = () => typeof navigator !== "undefined" && navigator.onLine;
const obj = (value: unknown): Obj => (typeof value === "object" && value !== null ? (value as Obj) : {});
const nowIso = () => new Date().toISOString();

function lsGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(key);
}

function lsSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, value);
}

function lsRemove(key: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(key);
}

function lsNum(key: string): number | null {
  const raw = lsGet(key);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function trimOrNull(value: unknown, max = 255): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, max);
  return text || null;
}

function toTs(value: unknown, fallback = Date.now()): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function deriveIdFromUuid(uuid: string): number {
  let hash = 0;
  for (let index = 0; index < uuid.length; index += 1) {
    hash = (hash * 31 + uuid.charCodeAt(index)) >>> 0;
  }
  return hash || 1;
}

function toRowId(value: unknown, uuid: string): number {
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed);
  return deriveIdFromUuid(uuid);
}

function parsePayload(payload: unknown): { list: Obj[]; hasMore: boolean; serverTime: string } {
  if (Array.isArray(payload)) {
    return { list: payload.map(obj), hasMore: false, serverTime: nowIso() };
  }

  const root = obj(payload);
  const meta = obj(root.meta);
  const topData = root.data;

  if (Array.isArray(topData)) {
    return { list: topData.map(obj), hasMore: Boolean(meta.has_more), serverTime: String(meta.server_time ?? nowIso()) };
  }

  const paged = obj(topData);
  if (Array.isArray(paged.data)) {
    const currentPage = Number(paged.current_page ?? 1);
    const lastPage = Number(paged.last_page ?? 1);
    return { list: paged.data.map(obj), hasMore: currentPage < lastPage, serverTime: String(meta.server_time ?? nowIso()) };
  }

  return { list: [], hasMore: false, serverTime: nowIso() };
}

function sanitizeHistory(input: unknown): ApartmentAssignmentHistoryRow {
  const record = obj(input);
  const uuid = String(record.uuid ?? "").trim();
  return {
    id: toRowId(record.id, uuid),
    uuid,
    apartment_id: Number(record.apartment_id ?? 0),
    apartment_uuid: trimOrNull(record.apartment_uuid, 100),
    apartment_code: trimOrNull(record.apartment_code, 100),
    unit_number: trimOrNull(record.unit_number, 50),
    project_id: record.project_id === null || record.project_id === undefined ? null : Number(record.project_id),
    project_uuid: trimOrNull(record.project_uuid, 100),
    project_name: trimOrNull(record.project_name, 255),
    project_location: trimOrNull(record.project_location, 255),
    township_id: record.township_id === null || record.township_id === undefined ? null : Number(record.township_id),
    township_uuid: trimOrNull(record.township_uuid, 100),
    township_code: trimOrNull(record.township_code, 100),
    township_name: trimOrNull(record.township_name, 255),
    township_location: trimOrNull(record.township_location, 255),
    previous_project_id:
      record.previous_project_id === null || record.previous_project_id === undefined ? null : Number(record.previous_project_id),
    previous_township_id:
      record.previous_township_id === null || record.previous_township_id === undefined ? null : Number(record.previous_township_id),
    created_by_user_id:
      record.created_by_user_id === null || record.created_by_user_id === undefined ? null : Number(record.created_by_user_id),
    created_by_user_uuid: trimOrNull(record.created_by_user_uuid, 100),
    created_by_user_name: trimOrNull(record.created_by_user_name, 255),
    change_type: String(record.change_type ?? "assigned").trim() || "assigned",
    notes: trimOrNull(record.notes, 4000),
    assigned_at: toTs(record.assigned_at),
    created_at: toTs(record.created_at ?? record.assigned_at),
    updated_at: toTs(record.updated_at ?? record.assigned_at),
  };
}

async function retentionCleanup(): Promise<number> {
  const retentionDays = getOfflineModuleRetentionDays("apartment_assignment_histories", RETENTION_DAYS);
  const cutoff = retentionDays <= 0 ? Date.now() : Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const oldRows = await db.apartment_assignment_histories.where("updated_at").below(cutoff).toArray();
  const removable = oldRows.map((row) => row.uuid);
  if (removable.length) {
    await db.apartment_assignment_histories.bulkDelete(removable);
  }
  return removable.length;
}

async function retentionCleanupIfDue(): Promise<number> {
  const now = Date.now();
  const lastRun = lsNum(CLEANUP_KEY);
  if (lastRun !== null && now - lastRun < CLEANUP_INTERVAL_MS) return 0;
  const removed = await retentionCleanup();
  lsSet(CLEANUP_KEY, String(now));
  return removed;
}

export async function apartmentAssignmentHistoriesPullToLocal(
  options: { apartmentUuid?: string | null; apartmentId?: number | null; silent?: boolean } = {},
): Promise<{ pulled: number }> {
  if (!isOnline()) return { pulled: 0 };

  const apartmentUuid = String(options.apartmentUuid ?? "").trim() || null;
  const apartmentId = Number(options.apartmentId ?? 0);
  const hasApartmentId = Number.isFinite(apartmentId) && apartmentId > 0;
  const isTargeted = Boolean(apartmentUuid) || hasApartmentId;
  const cachedSince = isTargeted ? null : lsGet(CURSOR_KEY);
  const localCount = apartmentUuid
    ? await db.apartment_assignment_histories.where("apartment_uuid").equals(apartmentUuid).count()
    : hasApartmentId
      ? await db.apartment_assignment_histories.where("apartment_id").equals(apartmentId).count()
    : await db.apartment_assignment_histories.count();
  const since = localCount > 0 ? cachedSince : null;
  if (!isTargeted && localCount === 0 && cachedSince) {
    lsRemove(CURSOR_KEY);
  }

  let page = 1;
  let pulled = 0;
  let serverTime = nowIso();

  while (true) {
    const params: Record<string, string | number> = { offline: 1, page, per_page: PULL_PAGE_SIZE };
    if (since && page === 1) params.since = since;
    if (apartmentUuid) params.apartment_uuid = apartmentUuid;
    if (!apartmentUuid && hasApartmentId) params.apartment_id = apartmentId;

    const response = await api.get("/api/apartment-assignment-histories", { params });
    const parsed = parsePayload(response.data);
    const rows = parsed.list
      .map(sanitizeHistory)
      .filter((row) => row.uuid && row.apartment_id > 0);

    if (rows.length) {
      await db.apartment_assignment_histories.bulkPut(rows);
      pulled += rows.length;
    }

    serverTime = parsed.serverTime;
    if (!parsed.hasMore) break;
    page += 1;
  }

  if (!isTargeted) {
    lsSet(CURSOR_KEY, serverTime);
    await retentionCleanupIfDue();
  }

  if (!options.silent) {
    emitAppEvent("apartment_assignment_histories:changed", { pulled, apartmentUuid, apartmentId: hasApartmentId ? apartmentId : null });
  }
  return { pulled };
}

export async function apartmentAssignmentHistoriesListLocal(input: {
  apartmentUuid?: string | null;
  apartmentId?: number | null;
}): Promise<ApartmentAssignmentHistoryRow[]> {
  const apartmentUuid = String(input.apartmentUuid ?? "").trim();
  const apartmentId = Number(input.apartmentId ?? 0);
  const hasApartmentId = Number.isFinite(apartmentId) && apartmentId > 0;
  if (!apartmentUuid && !hasApartmentId) return [];

  await retentionCleanupIfDue();
  const rows = await db.apartment_assignment_histories
    .filter((row) => {
      const rowApartmentUuid = String(row.apartment_uuid ?? "").trim();
      const rowApartmentId = Number(row.apartment_id ?? 0);

      return (
        (apartmentUuid !== "" && rowApartmentUuid === apartmentUuid) ||
        (hasApartmentId && rowApartmentId === apartmentId)
      );
    })
    .toArray();

  return rows.sort((left, right) => Number(right.assigned_at ?? 0) - Number(left.assigned_at ?? 0));
}
