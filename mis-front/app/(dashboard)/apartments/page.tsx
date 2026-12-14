"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSelector } from "react-redux";
import { ApartmentRow, ProjectRow, TownshipRow } from "@/db/localDB";
import RequirePermission from "@/components/auth/RequirePermission";
import { PageHeader } from "@/components/ui/PageHeader";
import { DataTable } from "@/components/ui/DataTable";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal } from "@/components/ui/modal";
import { FormField } from "@/components/ui/FormField";
import { Plus } from "lucide-react";
import ApartmentForm from "@/components/apartments/ApartmentForm";
import ApartmentExpandedRow from "@/components/apartments/ApartmentExpandedRow";
import { createApartmentColumns } from "@/components/apartments/apartment.columns";
import SecureQrCode from "@/components/qr/SecureQrCode";
import { buildQrAccessPath, buildQrAccessUrl } from "@/lib/secureQr";
import { subscribeAppEvent } from "@/lib/appEvents";
import { notifyError, notifySuccess } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import { useLanguage } from "../../context/LanguageContext";

import {
  createEmptyApartmentForm,
  type ApartmentFormData,
  type ApartmentStatus,
  type FormMode,
  type UsageType,
} from "@/components/apartments/apartment.types";

import {
  apartmentCreate,
  apartmentDelete,
  apartmentsListLocal,
  apartmentsPullToLocal,
  apartmentUpdate,
} from "@/modules/apartments/apartments.repo";
import { documentUpload } from "@/modules/documents/documents.repo";
import { projectsListLocal, projectsPullToLocal } from "@/modules/projects/projects.repo";
import { townshipsListLocal, townshipsPullToLocal } from "@/modules/townships/townships.repo";

const LOCAL_LIST_PAGE_SIZE = 200;
const TABLE_PAGE_SIZE = 10;
const ALL_PROJECTS_VALUE = "__all__";
const APARTMENT_CODE_PREFIX = "APT-";
const APARTMENT_CODE_MIN = 10000;
const APARTMENT_CODE_MAX = 99999;

function extractAttachmentFailureMessage(reason: unknown): string | null {
  if (reason instanceof Error && reason.message.trim()) {
    return reason.message.trim();
  }

  const apiMessage = (reason as { response?: { data?: { message?: unknown; errors?: Record<string, unknown> } } })?.response?.data;
  if (typeof apiMessage?.message === "string" && apiMessage.message.trim()) {
    return apiMessage.message.trim();
  }

  const errors = apiMessage?.errors;
  if (errors && typeof errors === "object") {
    for (const value of Object.values(errors)) {
      if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim()) {
        return value[0].trim();
      }
    }
  }

  if (typeof reason === "string" && reason.trim()) {
    return reason.trim();
  }

  return null;
}

const normalizeStatus = (value: string | null | undefined): ApartmentStatus => {
  const status = (value ?? "").trim().toLowerCase();
  if (status === "reserved" || status === "handed_over" || status === "sold" || status === "rented" || status === "company_use") return status;
  return "available";
};

const normalizeUsageType = (value: string | null | undefined): UsageType => {
  return (value ?? "").trim().toLowerCase() === "commercial" ? "commercial" : "residential";
};

function randomIndex(max: number): number {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const buffer = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buffer);
    return buffer[0] % max;
  }

  return Math.floor(Math.random() * max);
}

function formatApartmentCode(value: number | string): string {
  return `${APARTMENT_CODE_PREFIX}${String(value).trim()}`;
}

function buildRandomApartmentCode(): string {
  const range = APARTMENT_CODE_MAX - APARTMENT_CODE_MIN + 1;
  return formatApartmentCode(APARTMENT_CODE_MIN + randomIndex(range));
}

function buildUniqueApartmentCode(rows: ApartmentRow[], ignoreUuid?: string | null): string {
  const existingCodes = new Set(
    rows
      .filter((row) => row.uuid !== ignoreUuid)
      .map((row) => String(row.apartment_code ?? "").trim().toUpperCase())
      .filter(Boolean)
  );

  for (let attempt = 0; attempt < 25; attempt += 1) {
    const candidate = buildRandomApartmentCode();
    if (!existingCodes.has(candidate)) {
      return candidate;
    }
  }

  const fallbackNumber = Math.max(
    APARTMENT_CODE_MIN,
    Number(String(Date.now()).slice(-5)) || APARTMENT_CODE_MIN
  );

  return formatApartmentCode(fallbackNumber);
}

const toForm = (row: ApartmentRow): ApartmentFormData => ({
  project_id: row.project_id ? String(row.project_id) : "",
  township_id: row.township_id ? String(row.township_id) : "",
  apartment_code: row.apartment_code,
  usage_type: normalizeUsageType(row.usage_type),
  block_number: row.block_number ?? "",
  block_name: row.block_name ?? "",
  phase: row.phase ?? "",
  unit_number: row.unit_number,
  floor_number: row.floor_number ?? "",
  bedrooms: row.bedrooms,
  halls: row.halls,
  bathrooms: row.bathrooms,
  kitchens: row.kitchens,
  balcony: row.balcony ? "yes" : "no",
  area_sqm: String(row.area_sqm ?? ""),
  apartment_shape: row.apartment_shape ?? "",
  corridor: row.corridor ?? "",
  north_boundary: row.north_boundary ?? "",
  south_boundary: row.south_boundary ?? "",
  east_boundary: row.east_boundary ?? "",
  west_boundary: row.west_boundary ?? "",
  status: normalizeStatus(row.status),
  qr_code: row.qr_code ?? "",
  additional_info: row.additional_info ?? "",
  attachment_files: [],
});

export default function ApartmentsPage() {
  const router = useRouter();
  const { tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const isAdmin = hasAnyRole(user?.roles ?? [], "Admin");
  const canCreate = isAdmin || Boolean(user?.permissions?.includes("apartments.create"));
  const canUpdate = isAdmin || Boolean(user?.permissions?.includes("apartments.update"));
  const [rows, setRows] = useState<ApartmentRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [townships, setTownships] = useState<TownshipRow[]>([]);
  const [form, setForm] = useState<ApartmentFormData>(createEmptyApartmentForm());
  const [formError, setFormError] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<FormMode>(null);
  const [editingUuid, setEditingUuid] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ApartmentRow | null>(null);
  const [qrPreviewRow, setQrPreviewRow] = useState<ApartmentRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(ALL_PROJECTS_VALUE);
  const [generatedCode, setGeneratedCode] = useState("");
  const isEditing = formMode === "edit";

  const loadLocal = useCallback(async () => {
    const [localApartments, localProjects, localTownships] = await Promise.all([
      apartmentsListLocal({
        page: 1,
        pageSize: LOCAL_LIST_PAGE_SIZE,
      }),
      projectsListLocal({
        page: 1,
        pageSize: LOCAL_LIST_PAGE_SIZE,
      }),
      townshipsListLocal({
        page: 1,
        pageSize: LOCAL_LIST_PAGE_SIZE,
      }),
    ]);
    setRows(localApartments.items.map((item) => ({ ...item })));
    setProjects(localProjects.items.map((item) => ({ ...item })));
    setTownships(localTownships.items.map((item) => ({ ...item })));
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await loadLocal();
      await Promise.allSettled([apartmentsPullToLocal(), projectsPullToLocal(), townshipsPullToLocal()]);
      await loadLocal();
    } finally {
      setLoading(false);
    }
  }, [loadLocal]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onSyncComplete = () => {
      void refresh();
    };
    const unsubscribeApartments = subscribeAppEvent("apartments:changed", () => {
      void refresh();
    });
    const unsubscribeTownships = subscribeAppEvent("townships:changed", () => {
      void refresh();
    });
    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    return () => {
      unsubscribeApartments();
      unsubscribeTownships();
      window.removeEventListener("sync:complete", onSyncComplete as EventListener);
    };
  }, [refresh]);

  const closeForm = useCallback(() => {
    setFormMode(null);
    setEditingUuid(null);
    setFormError(null);
    setGeneratedCode("");
    setForm(createEmptyApartmentForm());
  }, []);

  const issueGeneratedCode = useCallback(
    (ignoreUuid?: string | null) => {
      const nextCode = buildUniqueApartmentCode(rows, ignoreUuid);
      setGeneratedCode(nextCode);
      return nextCode;
    },
    [rows]
  );

  const openCreateForm = useCallback(() => {
    if (formMode === "create") {
      closeForm();
      return;
    }
    const nextCode = issueGeneratedCode();
    setFormMode("create");
    setEditingUuid(null);
    setFormError(null);
    setForm({ ...createEmptyApartmentForm(), apartment_code: nextCode });
  }, [closeForm, formMode, issueGeneratedCode]);

  const openEditForm = useCallback((row: ApartmentRow) => {
    setFormMode("edit");
    setEditingUuid(row.uuid);
    setFormError(null);
    setGeneratedCode(row.apartment_code);
    setForm(toForm(row));
  }, []);

  const handleSave = useCallback(async () => {

    if (saving) return;
    const currentSelectedProject = projects.find((item) => String(item.id ?? "") === form.project_id) ?? null;
    const currentSelectedTownship = townships.find((item) => String(item.id ?? "") === form.township_id) ?? null;

    const normalizedProjectId = Number(form.project_id || 0);
    if (!(normalizedProjectId > 0)) {
      setFormError(tr("Project is required."));
      return;
    }
    const normalizedTownshipId = Number(form.township_id || 0);
    if (!(normalizedTownshipId > 0)) {
      setFormError(tr("Township is required."));
      return;
    }
    if (currentSelectedTownship && Number(currentSelectedTownship.project_id) !== normalizedProjectId) {
      setFormError(tr("Selected township does not belong to the selected project."));
      return;
    }

    const buildingNumber = form.block_number.trim().toUpperCase();
    if (!buildingNumber) {
      setFormError(tr("Building number is required."));
      return;
    }

    const unitNumber = form.unit_number.trim();
    if (!unitNumber) {
      setFormError(tr("Unit number is required."));
      return;
    }

    const apartmentCode = (isEditing ? form.apartment_code : generatedCode || form.apartment_code || issueGeneratedCode())
      .trim()
      .toUpperCase();
    if (!apartmentCode) {
      setFormError(tr("Apartment code could not be generated. Please try again."));
      return;
    }

    const areaRaw = form.area_sqm.trim();
    const areaValue = areaRaw === "" ? 0 : Number(areaRaw);
    if (areaRaw !== "" && (!Number.isFinite(areaValue) || areaValue < 0)) {
      setFormError(tr("Area must be a non-negative number."));
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        project_id: normalizedProjectId,
        project_uuid: currentSelectedProject?.uuid ?? null,
        township_id: normalizedTownshipId,
        township_uuid: currentSelectedTownship?.uuid ?? null,
        apartment_code: apartmentCode,
        usage_type: normalizeUsageType(form.usage_type),
        block_number: buildingNumber,
        building_number: buildingNumber,
        block_name: form.block_name.trim(),
        phase: form.phase.trim(),
        unit_number: unitNumber,
        floor_number: form.floor_number.trim(),
        bedrooms: Number(form.bedrooms) || 0,
        halls: Number(form.halls) || 0,
        bathrooms: Number(form.bathrooms) || 0,
        kitchens: Number(form.kitchens) || 0,
        balcony: form.balcony === "yes",
        area_sqm: areaValue,
        apartment_shape: form.apartment_shape.trim(),
        corridor: form.corridor.trim(),
        north_boundary: form.north_boundary.trim(),
        south_boundary: form.south_boundary.trim(),
        east_boundary: form.east_boundary.trim(),
        west_boundary: form.west_boundary.trim(),
        status: normalizeStatus(form.status),
        qr_code: form.qr_code.trim(),
        additional_info: form.additional_info.trim(),
      };
      const savedApartment = editingUuid
        ? await apartmentUpdate(editingUuid, payload)
        : await apartmentCreate(payload);

      if (form.attachment_files.length > 0) {
        const attachmentResults = await Promise.allSettled(
          form.attachment_files.map((file) => {
            const isImage = file.type.startsWith("image/");
            return documentUpload({
              module: "apartment",
              documentType: isImage ? "apartment_image" : "apartment_document",
              referenceId: savedApartment.id,
              referenceUuid: savedApartment.uuid,
              referenceLabel: `${savedApartment.apartment_code} - Unit ${savedApartment.unit_number}`.trim(),
              file,
            });
          })
        );

        const succeeded = attachmentResults.filter((result) => result.status === "fulfilled").length;
        const failed = attachmentResults.length - succeeded;
        const failureDetails = attachmentResults
          .filter((result): result is PromiseRejectedResult => result.status === "rejected")
          .map((result) => extractAttachmentFailureMessage(result.reason))
          .filter((message): message is string => Boolean(message));

        if (failed > 0) {
          notifyError(
            `${failed} ${tr(failed === 1 ? "Apartment Attachment" : "Apartment Attachments")} ${tr("could not be linked right now. The apartment itself was saved successfully.")}${
              failureDetails[0] ? ` ${tr("Reason:")} ${failureDetails[0]}` : ""
            }`
          );
        } else if (succeeded > 0) {
          notifySuccess(
            `${succeeded} ${tr(succeeded === 1 ? "Apartment Attachment" : "Apartment Attachments")} ${tr("linked successfully.")}`
          );
        }
      }

      closeForm();
      await refresh();
    } catch (error: unknown) {
      setFormError(error instanceof Error ? tr(error.message) : tr("Save failed."));
    } finally {
      setSaving(false);
    }
  }, [closeForm, editingUuid, form, generatedCode, isEditing, issueGeneratedCode, projects, refresh, saving, townships, tr]);

  const handleDelete = useCallback(async () => {
    if (!pendingDelete?.uuid) return;
    try {
      await apartmentDelete(pendingDelete.uuid);
      if (editingUuid === pendingDelete.uuid) {
        closeForm();
      }
      setPendingDelete(null);
      await refresh();
    } catch (error) {
      console.error("Delete failed:", error);
    }
  }, [closeForm, editingUuid, pendingDelete, refresh]);

  const handleViewQr = useCallback((row: ApartmentRow) => {
    setQrPreviewRow(row);
  }, []);

  const handleViewApartment = useCallback(
    (row: ApartmentRow) => {
      const targetIdentifier =
        String(row.uuid ?? "").trim() ||
        String(row.apartment_code ?? "").trim().toUpperCase() ||
        (typeof row.id === "number" && Number.isFinite(row.id) ? String(row.id) : "");

      if (!targetIdentifier) {
        notifyError(tr("This apartment does not have a valid identifier yet."));
        return;
      }

      if (typeof window !== "undefined") {
        const payload = JSON.stringify(row);
        const storageTargets = [window.sessionStorage, window.localStorage];
        const snapshotKeys = [
          `apartment-view:${targetIdentifier}`,
          row.apartment_code ? `apartment-view:${String(row.apartment_code).trim().toUpperCase()}` : null,
          row.uuid ? `apartment-view:${row.uuid}` : null,
          typeof row.id === "number" && Number.isFinite(row.id) ? `apartment-view:${String(row.id)}` : null,
        ].filter((value): value is string => Boolean(value));

        for (const storage of storageTargets) {
          for (const key of snapshotKeys) {
            try {
              storage.setItem(key, payload);
            } catch {}
          }
        }
      }

      router.push(`/apartments/${encodeURIComponent(targetIdentifier)}`);
    },
    [router, tr]
  );

  const handleCopyQrLink = useCallback(async () => {
    const token = String(qrPreviewRow?.qr_access_token ?? "").trim();
    if (!token) return;

    try {
      await navigator.clipboard.writeText(buildQrAccessUrl(token));
      notifySuccess(tr("QR access link copied."));
    } catch {
      notifyError(tr("Could not copy QR access link."));
    }
  }, [qrPreviewRow?.qr_access_token, tr]);

  const projectById = useMemo(() => {
    const map = new Map<number, ProjectRow>();
    for (const project of projects) {
      if (typeof project.id === "number" && Number.isFinite(project.id)) {
        map.set(Number(project.id), project);
      }
    }
    return map;
  }, [projects]);

  const townshipById = useMemo(() => {
    const map = new Map<number, TownshipRow>();
    for (const township of townships) {
      if (typeof township.id === "number" && Number.isFinite(township.id)) {
        map.set(Number(township.id), township);
      }
    }
    return map;
  }, [townships]);

  const projectOptions = useMemo(
    () =>
      projects
        .filter((item) => Number(item.id ?? 0) > 0)
        .map((item) => ({
          value: String(item.id ?? ""),
          label: item.location ? `${item.name} - ${item.location}` : item.name,
        }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    [projects]
  );

  const selectedProject = useMemo(
    () => projects.find((item) => String(item.id ?? "") === form.project_id) ?? null,
    [form.project_id, projects]
  );

  const townshipOptions = useMemo(
    () =>
      townships
        .filter((item) => Number(item.id ?? 0) > 0)
        .filter((item) => !form.project_id || String(item.project_id ?? "") === form.project_id)
        .map((item) => ({
          value: String(item.id ?? ""),
          label: item.location ? `${item.code} - ${item.name} - ${item.location}` : `${item.code} - ${item.name}`,
        }))
        .sort((left, right) => left.label.localeCompare(right.label)),
    [form.project_id, townships]
  );

  useEffect(() => {
    if (!form.project_id || !form.township_id) return;
    const township = townships.find((item) => String(item.id ?? "") === form.township_id);
    if (!township) return;
    if (String(township.project_id ?? "") !== form.project_id) {
      setForm((previous) => ({ ...previous, township_id: "" }));
    }
  }, [form.project_id, form.township_id, townships]);

  const displayRows = useMemo(
    () =>
      rows.map((row) => {
        const township = row.township_id ? townshipById.get(Number(row.township_id)) : null;
        const resolvedProjectId = township?.project_id ?? row.project_id;
        if (!resolvedProjectId) {
          return township
            ? {
                ...row,
                project_id: township.project_id,
                project_uuid: row.project_uuid ?? township.project_uuid ?? null,
                project_name: row.project_name ?? township.project_name ?? null,
                project_location: row.project_location ?? township.project_location ?? null,
                township_uuid: row.township_uuid ?? township.uuid,
                township_code: row.township_code ?? township.code,
                township_name: row.township_name ?? township.name,
                township_location: row.township_location ?? township.location ?? null,
              }
            : row;
        }
        const project = projectById.get(Number(resolvedProjectId));
        if (!project) return row;

        return {
          ...row,
          project_id: resolvedProjectId,
          project_uuid: row.project_uuid ?? township?.project_uuid ?? project.uuid,
          project_name: row.project_name ?? township?.project_name ?? project.name,
          project_location: row.project_location ?? township?.project_location ?? project.location ?? null,
          township_uuid: row.township_uuid ?? township?.uuid ?? null,
          township_code: row.township_code ?? township?.code ?? null,
          township_name: row.township_name ?? township?.name ?? null,
          township_location: row.township_location ?? township?.location ?? null,
        };
      }),
    [projectById, rows, townshipById]
  );

  const filteredRows = useMemo(() => {
    if (selectedProjectId === ALL_PROJECTS_VALUE) {
      return displayRows;
    }

    return displayRows.filter((row) => String(row.project_id ?? "") === selectedProjectId);
  }, [displayRows, selectedProjectId]);

  const activeProjectFilter = useMemo(
    () => projects.find((item) => String(item.id ?? "") === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const availableCount = useMemo(
    () => filteredRows.filter((row) => normalizeStatus(row.status) === "available").length,
    [filteredRows]
  );

  const columns = useMemo(
    () => createApartmentColumns(tr),
    [tr]
  );

  const renderExpandedApartmentRow = useCallback(
    (row: ApartmentRow) => <ApartmentExpandedRow row={row} onViewQr={handleViewQr} />,
    [handleViewQr]
  );

  const qrPreviewToken = String(qrPreviewRow?.qr_access_token ?? "").trim();
  const qrPreviewStatus = String(qrPreviewRow?.qr_access_status ?? "").trim() || "Ready";
  const qrPreviewUnit = qrPreviewRow
    ? `${qrPreviewRow.block_number ? `${qrPreviewRow.block_number}-` : ""}${qrPreviewRow.unit_number}`
    : "-";

  return (
    <RequirePermission permission={["apartments.view", "apartments.create", "apartments.update"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader title="Apartments" subtitle="Manage apartment records with online and offline CRUD">
          {canCreate ? (
            <button
              type="button"
              onClick={openCreateForm}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
            >
              <Plus size={16} />
              {formMode === "create" ? tr("Hide Form") : tr("Create Apartment")}
            </button>
          ) : null}
        </PageHeader>

        <ApartmentForm
          open={Boolean(formMode)}
          mode={isEditing ? "edit" : "create"}
          value={form}
          error={formError}
          submitting={saving}
          projectOptions={projectOptions}
          townshipOptions={townshipOptions}
          generatedCode={generatedCode}
          onChange={setForm}
          onCancel={closeForm}
          onSubmit={() => {
            void handleSave();
          }}
        />

        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,320px)_1fr]">
            <FormField
              label="Project Filter"
              type="select"
              value={selectedProjectId}
              onChange={(value) => setSelectedProjectId(String(value))}
              options={[
                { value: ALL_PROJECTS_VALUE, label: "All Projects" },
                ...projectOptions,
              ]}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{tr("Scope")}</div>
                <div className="mt-2 text-sm font-semibold text-slate-900 dark:text-white">
                  {activeProjectFilter ? activeProjectFilter.name : tr("All projects")}
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {activeProjectFilter?.location || tr("Showing every apartment record")}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{tr("Apartments")}</div>
                <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{filteredRows.length}</div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{tr("Filtered apartment count")}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{tr("Available")}</div>
                <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{availableCount}</div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{tr("Ready for allocation or sale")}</div>
              </div>
            </div>
          </div>
        </div>

        <DataTable
          columns={columns}
          data={filteredRows}
          loading={loading}
          compact
          mobileStack
          noHorizontalScroll
          expandableRows
          renderExpandedRow={renderExpandedApartmentRow}
          onView={handleViewApartment}
          onEdit={canUpdate ? openEditForm : undefined}
          onDelete={canUpdate ? setPendingDelete : undefined}
          searchKeys={[
            "project_name",
            "project_location",
            "township_name",
            "township_code",
            "township_location",
            "apartment_code",
            "usage_type",
            "unit_number",
            "status",
            "block_number",
            "floor_number",
            "apartment_shape",
            "corridor",
            "north_boundary",
            "south_boundary",
            "east_boundary",
            "west_boundary",
            "additional_info",
          ]}
          pageSize={TABLE_PAGE_SIZE}
        />

        <ConfirmDialog
          isOpen={Boolean(pendingDelete)}
          onClose={() => setPendingDelete(null)}
          onConfirm={() => {
            void handleDelete();
          }}
          title={tr("Delete Apartment")}
          message={`Are you sure you want to delete apartment ${pendingDelete?.apartment_code ?? ""}? This action cannot be undone.`}
        />

        <Modal
          isOpen={Boolean(qrPreviewRow)}
          onClose={() => setQrPreviewRow(null)}
          title={qrPreviewRow ? `${tr("QR Access")} - ${qrPreviewRow.apartment_code}` : tr("QR Access")}
          size="md"
        >
          {qrPreviewRow ? (
            <div className="space-y-5">
              <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{tr("Apartment")}</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">{qrPreviewRow.apartment_code}</div>
                </div>
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{tr("Unit")}</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">{qrPreviewUnit}</div>
                </div>
                <div>
                  <div className="text-xs font-medium uppercase tracking-[0.14em] text-slate-500">{tr("QR Status")}</div>
                  <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">{tr(qrPreviewStatus)}</div>
                </div>
              </div>

              <div className="flex flex-col items-center gap-4 rounded-2xl border border-slate-200 bg-white p-6 dark:border-[#2a2a3e] dark:bg-[#101018]">
                <SecureQrCode
                  token={qrPreviewToken}
                  size={220}
                  label={tr("Scan to open the secure apartment access page")}
                  captionClassName="max-w-[240px]"
                />
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => window.open(buildQrAccessPath(qrPreviewToken), "_blank", "noopener,noreferrer")}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
                  >
                    {tr("Open Page")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopyQrLink();
                    }}
                    className="rounded-lg border border-blue-200 px-4 py-2 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 dark:border-blue-500/30 dark:text-blue-300 dark:hover:bg-blue-500/10"
                  >
                    {tr("Copy Link")}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </Modal>
      </div>
    </RequirePermission>
  );
}
