"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSelector } from "react-redux";
import RequirePermission from "@/components/auth/RequirePermission";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/PageHeader";
import type { EmployeeRow, ProjectRow, TownshipRow } from "@/db/localDB";
import { notifyError } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import { employeePullToLocal, employeesListLocal } from "@/modules/employees/employees.repo";
import {
  projectCreate,
  projectDelete,
  projectsListLocal,
  projectsPullToLocal,
  projectUpdate,
  type ProjectInput,
} from "@/modules/projects/projects.repo";
import {
  townshipCreate,
  townshipDelete,
  townshipsListLocal,
  townshipsPullToLocal,
  townshipUpdate,
  type TownshipInput,
} from "@/modules/townships/townships.repo";
import { useLanguage } from "../../context/LanguageContext";

type SyncCompleteDetail = { syncedAny?: boolean; cleaned?: boolean; entities?: string[] };
type ProjectFormState = {
  name: string;
  location: string;
  status: "planned" | "active" | "completed";
  start_date: string;
  end_date: string;
};
type TownshipFormState = {
  code: string;
  name: string;
  location: string;
  status: "active" | "inactive";
  notes: string;
};
type ProjectTableRow = ProjectRow & { assigned_employee_names: string; township_count_value: number };
type ProjectAssignmentDraft = { id: string; name: string; job_title?: string | null };

const LOCAL_PAGE_SIZE = 500;
const TABLE_PAGE_SIZE = 10;
const PROJECT_SYNC_ENTITIES = new Set(["projects", "employees", "townships"]);

function toDateLabel(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "-";
  return new Date(value).toLocaleDateString();
}

function createEmptyForm(): ProjectFormState {
  return {
    name: "",
    location: "",
    status: "planned",
    start_date: "",
    end_date: "",
  };
}

function createEmptyTownshipForm(): TownshipFormState {
  return {
    code: "",
    name: "",
    location: "",
    status: "active",
    notes: "",
  };
}

function toDateInput(value?: number | null): string {
  return value ? new Date(value).toISOString().slice(0, 10) : "";
}

function normalizeAssignmentIds(row: Pick<ProjectRow, "assigned_employee_ids">): string[] {
  return (row.assigned_employee_ids ?? []).map((id) => String(id));
}

function normalizeForm(row: ProjectRow): ProjectFormState {
  return {
    name: row.name || "",
    location: row.location || "",
    status: row.status === "active" || row.status === "completed" ? row.status : "planned",
    start_date: toDateInput(row.start_date),
    end_date: toDateInput(row.end_date),
  };
}

function normalizeTownshipForm(row: TownshipRow): TownshipFormState {
  return {
    code: row.code || "",
    name: row.name || "",
    location: row.location || "",
    status: String(row.status ?? "").trim().toLowerCase() === "inactive" ? "inactive" : "active",
    notes: row.notes || "",
  };
}

function statusBadge(status: string) {
  if (status === "active") return <Badge color="emerald">active</Badge>;
  if (status === "completed") return <Badge color="blue">completed</Badge>;
  return <Badge color="amber">planned</Badge>;
}

function employeeDisplayName(employee: Pick<EmployeeRow, "first_name" | "last_name" | "email">): string {
  return [employee.first_name, employee.last_name].filter(Boolean).join(" ").trim() || employee.email || "Employee";
}

function buildAssignmentPayload(project: ProjectRow, assignedEmployeeIds: string[]): ProjectInput {
  return {
    name: project.name,
    location: project.location || null,
    status: project.status === "active" || project.status === "completed" ? project.status : "planned",
    start_date: toDateInput(project.start_date) || null,
    end_date: toDateInput(project.end_date) || null,
    assigned_employee_ids: assignedEmployeeIds
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0),
  };
}

export default function ProjectsPage() {
  const { tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const isAdmin = hasAnyRole(user?.roles ?? [], "Admin");
  const canCreate = isAdmin || Boolean(user?.permissions?.includes("projects.create"));
  const canUpdate = isAdmin || Boolean(user?.permissions?.includes("projects.update"));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<ProjectRow[]>([]);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [townships, setTownships] = useState<TownshipRow[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectRow | null>(null);
  const [assignmentProject, setAssignmentProject] = useState<ProjectRow | null>(null);
  const [assignmentDraftIds, setAssignmentDraftIds] = useState<string[]>([]);
  const [assignmentSaving, setAssignmentSaving] = useState(false);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [townshipProject, setTownshipProject] = useState<ProjectRow | null>(null);
  const [editingTownship, setEditingTownship] = useState<TownshipRow | null>(null);
  const [townshipFormOpen, setTownshipFormOpen] = useState(false);
  const [townshipForm, setTownshipForm] = useState<TownshipFormState>(createEmptyTownshipForm());
  const [townshipSaving, setTownshipSaving] = useState(false);
  const [townshipError, setTownshipError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProjectRow | null>(null);
  const [pendingTownshipDelete, setPendingTownshipDelete] = useState<TownshipRow | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState<ProjectFormState>(createEmptyForm());

  const loadLocal = useCallback(async () => {
    const [projectPage, employeePage, townshipPage] = await Promise.all([
      projectsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      employeesListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      townshipsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
    ]);
    setRows(projectPage.items);
    setEmployees(employeePage.items);
    setTownships(townshipPage.items);
  }, []);

  const refresh = useCallback(async (options?: { showLoader?: boolean; entitiesToPull?: string[] }) => {
    const showLoader = options?.showLoader ?? true;
    const entitiesToPull = options?.entitiesToPull ?? ["projects", "employees", "townships"];

    if (showLoader) setLoading(true);
    try {
      await loadLocal();
      if (!entitiesToPull.length) return;

      let pullFailed = false;
      try {
        const tasks: Promise<unknown>[] = [];
        if (entitiesToPull.includes("projects")) tasks.push(projectsPullToLocal());
        if (entitiesToPull.includes("employees")) tasks.push(employeePullToLocal());
        if (entitiesToPull.includes("townships")) tasks.push(townshipsPullToLocal());
        await Promise.all(tasks);
      } catch {
        pullFailed = true;
      }

      await loadLocal();
      if (pullFailed && rows.length === 0) {
        notifyError(tr("Unable to refresh projects from server. Using local data only."));
      }
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [loadLocal, rows.length, tr]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onSyncComplete = (event: Event) => {
      const detail = (event as CustomEvent<SyncCompleteDetail>).detail;
      if (detail?.cleaned) {
        void refresh({ showLoader: false, entitiesToPull: [] });
        return;
      }

      const entities = Array.isArray(detail?.entities) ? detail.entities : [];
      const touched = entities.filter((entity) => PROJECT_SYNC_ENTITIES.has(entity));
      if (!touched.length) return;
      void refresh({ showLoader: false, entitiesToPull: touched });
    };

    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    return () => window.removeEventListener("sync:complete", onSyncComplete as EventListener);
  }, [refresh]);

  const summary = useMemo(() => ({
    total: rows.length,
    planned: rows.filter((row) => row.status === "planned").length,
    active: rows.filter((row) => row.status === "active").length,
    completed: rows.filter((row) => row.status === "completed").length,
    townships: townships.length,
  }), [rows, townships.length]);

  const openCreate = useCallback(() => {
    setEditing(null);
    setForm(createEmptyForm());
    setFormError(null);
    setFormOpen(true);
  }, []);

  const openEdit = useCallback((row: ProjectRow) => {
    setEditing(row);
    setForm(normalizeForm(row));
    setFormError(null);
    setFormOpen(true);
  }, []);

  const closeForm = useCallback(() => {
    setFormOpen(false);
    setEditing(null);
    setFormError(null);
    setForm(createEmptyForm());
  }, []);

  const openAssignmentModal = useCallback((row: ProjectRow) => {
    setAssignmentProject(row);
    setAssignmentDraftIds(normalizeAssignmentIds(row));
    setAssignmentSaving(false);
    setAssignmentError(null);
  }, []);

  const closeAssignmentModal = useCallback(() => {
    setAssignmentProject(null);
    setAssignmentDraftIds([]);
    setAssignmentSaving(false);
    setAssignmentError(null);
  }, [tr]);

  const resetTownshipForm = useCallback(() => {
    setEditingTownship(null);
    setTownshipForm(createEmptyTownshipForm());
    setTownshipError(null);
  }, []);

  const openTownshipManager = useCallback((row: ProjectRow) => {
    if (!(Number(row.id ?? 0) > 0) || !row.uuid) {
      notifyError(tr("This project is not ready for township management yet."));
      return;
    }

    setTownshipProject(row);
    setTownshipFormOpen(true);
    setEditingTownship(null);
    setTownshipForm(createEmptyTownshipForm());
    setTownshipError(null);
  }, []);

  const closeTownshipManager = useCallback(() => {
    setTownshipFormOpen(false);
    setTownshipProject(null);
    setEditingTownship(null);
    setTownshipForm(createEmptyTownshipForm());
    setTownshipSaving(false);
    setTownshipError(null);
    setPendingTownshipDelete(null);
  }, []);

  const openTownshipEdit = useCallback((row: TownshipRow) => {
    setEditingTownship(row);
    setTownshipForm(normalizeTownshipForm(row));
    setTownshipError(null);
  }, []);

  const submitForm = useCallback(async () => {
    if (saving) return;
    setSaving(true);
    setFormError(null);
    try {
      const payload: ProjectInput = {
        name: form.name,
        location: form.location || null,
        status: form.status,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
      };

      if (editing?.uuid) {
        await projectUpdate(editing.uuid, payload);
      } else {
        await projectCreate(payload);
      }

      closeForm();
      await loadLocal();
    } catch (error: unknown) {
      setFormError(error instanceof Error ? tr(error.message) : tr("Unable to save project."));
    } finally {
      setSaving(false);
    }
  }, [closeForm, editing?.uuid, form, loadLocal, saving, tr]);

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete) return;
    try {
      await projectDelete(pendingDelete.uuid);
      setPendingDelete(null);
      await loadLocal();
    } catch {
      // Repo already surfaces a readable message.
    }
  }, [loadLocal, pendingDelete]);

  const submitTownship = useCallback(async () => {
    if (!townshipProject?.id || !townshipProject.uuid || townshipSaving) return;

    setTownshipSaving(true);
    setTownshipError(null);
    try {
      const payload: TownshipInput = {
        project_id: Number(townshipProject.id),
        project_uuid: townshipProject.uuid,
        code: townshipForm.code,
        name: townshipForm.name,
        location: townshipForm.location || null,
        status: townshipForm.status,
        notes: townshipForm.notes || null,
      };

      if (editingTownship?.uuid) {
        await townshipUpdate(editingTownship.uuid, payload);
      } else {
        await townshipCreate(payload);
      }

      resetTownshipForm();
      await loadLocal();
    } catch (error: unknown) {
      setTownshipError(error instanceof Error ? tr(error.message) : tr("Unable to save township."));
    } finally {
      setTownshipSaving(false);
    }
  }, [editingTownship?.uuid, loadLocal, resetTownshipForm, townshipForm, townshipProject?.id, townshipProject?.uuid, townshipSaving, tr]);

  const confirmTownshipDelete = useCallback(async () => {
    if (!pendingTownshipDelete?.uuid) return;
    try {
      await townshipDelete(pendingTownshipDelete.uuid);
      if (editingTownship?.uuid === pendingTownshipDelete.uuid) {
        resetTownshipForm();
      }
      setPendingTownshipDelete(null);
      await loadLocal();
    } catch {
      // Repo already surfaces a readable message.
    }
  }, [editingTownship?.uuid, loadLocal, pendingTownshipDelete, resetTownshipForm]);

  const submitAssignment = useCallback(async () => {
    if (!assignmentProject?.uuid || assignmentSaving) return;
    setAssignmentSaving(true);
    setAssignmentError(null);
    try {
      await projectUpdate(assignmentProject.uuid, buildAssignmentPayload(assignmentProject, assignmentDraftIds));
      closeAssignmentModal();
      await loadLocal();
    } catch (error: unknown) {
      setAssignmentError(error instanceof Error ? tr(error.message) : tr("Unable to save employee assignments."));
    } finally {
      setAssignmentSaving(false);
    }
  }, [assignmentDraftIds, assignmentProject, assignmentSaving, closeAssignmentModal, loadLocal, tr]);

  const townshipsByProjectId = useMemo(() => {
    const map = new Map<number, TownshipRow[]>();

    for (const township of townships) {
      const projectId = Number(township.project_id ?? 0);
      if (!(projectId > 0)) continue;
      const current = map.get(projectId) ?? [];
      current.push(township);
      map.set(projectId, current);
    }

    for (const [projectId, items] of map.entries()) {
      map.set(
        projectId,
        [...items].sort((left, right) => `${left.code} ${left.name}`.localeCompare(`${right.code} ${right.name}`))
      );
    }

    return map;
  }, [townships]);

  const activeProjectTownships = useMemo(
    () => (townshipProject?.id ? townshipsByProjectId.get(Number(townshipProject.id)) ?? [] : []),
    [townshipProject?.id, townshipsByProjectId]
  );

  const tableRows = useMemo<ProjectTableRow[]>(() => rows.map((row) => ({
    ...row,
    assigned_employee_names: (row.assigned_employees ?? []).map((employee) => employee.name ?? "").filter(Boolean).join(", "),
    township_count_value:
      (typeof row.id === "number" && Number.isFinite(row.id)
        ? townshipsByProjectId.get(Number(row.id))?.length
        : undefined) ?? row.township_count ?? 0,
  })), [rows, townshipsByProjectId]);

  const assignedEmployeeDrafts = useMemo<ProjectAssignmentDraft[]>(
    () =>
      assignmentDraftIds.reduce<ProjectAssignmentDraft[]>((acc, employeeId) => {
        const employee = employees.find((item) => String(item.id ?? "") === employeeId);
        if (employee) {
          acc.push({
            id: employeeId,
            name: employeeDisplayName(employee),
            job_title: employee.job_title || null,
          });
          return acc;
        }

        const assignedEmployee = assignmentProject?.assigned_employees?.find((item) => String(item.id ?? "") === employeeId);
        if (!assignedEmployee) return acc;

        acc.push({
          id: employeeId,
          name: assignedEmployee.name || `Employee ${employeeId}`,
          job_title: assignedEmployee.job_title || null,
        });
        return acc;
      }, []),
    [assignmentDraftIds, assignmentProject?.assigned_employees, employees]
  );

  const assignmentEmployeeIds = useMemo(() => new Set(assignmentDraftIds), [assignmentDraftIds]);

  const sortedEmployees = useMemo(
    () =>
      [...employees].sort((left, right) => {
        const leftId = String(left.id ?? "");
        const rightId = String(right.id ?? "");
        const leftAssigned = assignmentEmployeeIds.has(leftId);
        const rightAssigned = assignmentEmployeeIds.has(rightId);
        if (leftAssigned !== rightAssigned) return leftAssigned ? -1 : 1;
        return employeeDisplayName(left).localeCompare(employeeDisplayName(right));
      }),
    [assignmentEmployeeIds, employees]
  );

  const columns = useMemo<Column<ProjectTableRow>[]>(() => [
    { key: "name", label: "Project", render: (item) => <span className="font-semibold">{item.name}</span> },
    { key: "location", label: "Location", render: (item) => item.location || "-" },
    {
      key: "township_count_value",
      label: "Townships",
      render: (item) => (
        <div className="flex min-w-[9rem] flex-col items-start gap-2">
          <span className="text-sm text-slate-700 dark:text-slate-300">
            {item.township_count_value} {tr(item.township_count_value === 1 ? "township" : "townships")}
          </span>
          {canUpdate ? (
            <button
              type="button"
              onClick={() => openTownshipManager(item)}
              className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20"
            >
              {tr("Manage Townships")}
            </button>
          ) : null}
        </div>
      ),
    },
    { key: "project_manager_name", label: "Manager", render: (item) => item.project_manager_name || "-" },
    {
      key: "assigned_employee_names",
      label: "Assigned",
      render: (item) => {
        const count = item.assigned_employee_ids?.length ?? 0;
        return (
          <div className="flex min-w-[8rem] flex-col items-start gap-2">
            <span className="text-sm text-slate-700 dark:text-slate-300">
              {count ? `${count} ${tr(count === 1 ? "employee assigned" : "employees assigned")}` : tr("No employees assigned")}
            </span>
            {canUpdate ? (
              <button
                type="button"
                onClick={() => openAssignmentModal(item)}
                className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200 dark:hover:bg-blue-500/20"
              >
                {tr("Assign Employee")}
              </button>
            ) : null}
          </div>
        );
      },
    },
    { key: "status", label: "Status", render: (item) => statusBadge(item.status) },
    { key: "start_date", label: "Start", render: (item) => toDateLabel(item.start_date) },
    { key: "end_date", label: "End", render: (item) => toDateLabel(item.end_date) },
    { key: "updated_at", label: "Updated", render: (item) => toDateLabel(item.updated_at) },
  ], [canUpdate, openAssignmentModal, openTownshipManager, tr]);

  return (
    <RequirePermission permission={["projects.view", "projects.create", "projects.update", "inventory.request"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader title="Projects" subtitle="Offline-first project master data for inventory and asset workflows.">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { void refresh(); }}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Sync Projects")}
            </button>
            {canCreate ? (
              <button
                type="button"
                onClick={openCreate}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
              >
                {tr("Create Project")}
              </button>
            ) : null}
          </div>
        </PageHeader>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {[{ label: "Total", value: summary.total }, { label: "Planned", value: summary.planned }, { label: "Active", value: summary.active }, { label: "Completed", value: summary.completed }, { label: "Townships", value: summary.townships }].map((card) => (
            <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
              <div className="text-sm font-medium text-slate-500">{tr(card.label)}</div>
              <div className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">{card.value}</div>
            </div>
          ))}
        </div>

        <div className="mt-6">
          <DataTable
            columns={columns}
            data={tableRows}
            loading={loading}
            onEdit={canUpdate ? openEdit : undefined}
            onDelete={canUpdate ? setPendingDelete : undefined}
            searchKeys={["name", "location", "status", "project_manager_name", "assigned_employee_names"]}
            pageSize={TABLE_PAGE_SIZE}
            expandableRows
            compact
            renderExpandedRow={(row) => (
              <div className="space-y-4">
                <div className="grid gap-3 md:grid-cols-3">
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">{tr("Manager")}</div>
                    <div className="mt-1 font-medium text-slate-900 dark:text-white">{row.project_manager_name || "-"}</div>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">{tr("Start")}</div>
                    <div className="mt-1 font-medium text-slate-900 dark:text-white">{toDateLabel(row.start_date)}</div>
                  </div>
                  <div>
                    <div className="text-xs uppercase tracking-wide text-slate-500">{tr("End")}</div>
                    <div className="mt-1 font-medium text-slate-900 dark:text-white">{toDateLabel(row.end_date)}</div>
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wide text-slate-500">{tr("Assigned Employees")}</div>
                  {row.assigned_employees?.length ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {row.assigned_employees.map((employee) => (
                        <span key={`${row.uuid}-${employee.id ?? employee.uuid ?? employee.name}`} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-slate-200">
                          {employee.name || "Employee"}{employee.job_title ? ` • ${employee.job_title}` : ""}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1 text-sm text-slate-500">{tr("No employees assigned.")}</div>
                  )}
                </div>
                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <div className="text-xs uppercase tracking-wide text-slate-500">{tr("Townships")}</div>
                    {canUpdate ? (
                      <button
                        type="button"
                        onClick={() => openTownshipManager(row)}
                        className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20"
                      >
                        {tr("Manage Townships")}
                      </button>
                    ) : null}
                  </div>
                  {(townshipsByProjectId.get(Number(row.id ?? 0)) ?? []).length ? (
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {(townshipsByProjectId.get(Number(row.id ?? 0)) ?? []).map((township) => (
                        <div
                          key={township.uuid}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-xs dark:border-[#2a2a3e] dark:bg-[#0a0a0f]"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {township.code} - {township.name}
                          </div>
                          <div className="mt-1 text-slate-500">{township.location || tr("No township location")}</div>
                          <div className="mt-2 flex items-center justify-between gap-3">
                            <Badge color={String(township.status ?? "").trim().toLowerCase() === "inactive" ? "slate" : "emerald"}>
                              {township.status || "active"}
                            </Badge>
                            <span className="text-slate-500">
                              {Number(township.apartment_count ?? 0)} {tr(Number(township.apartment_count ?? 0) === 1 ? "apartment" : "apartments")}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mt-1 text-sm text-slate-500">
                      {tr("No townships added yet. Create at least one township before assigning apartments.")}
                    </div>
                  )}
                </div>
              </div>
            )}
          />
        </div>
      </div>

      <Modal isOpen={formOpen} onClose={closeForm} title={editing ? tr("Edit Project") : tr("Create Project")} size="lg">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FormField label="Project Name" value={form.name} onChange={(value) => setForm((prev) => ({ ...prev, name: String(value) }))} required />
            <FormField label="Location" value={form.location} onChange={(value) => setForm((prev) => ({ ...prev, location: String(value) }))} />
            <FormField
              label="Status"
              type="select"
              value={form.status}
              onChange={(value) => setForm((prev) => ({ ...prev, status: String(value) as ProjectFormState["status"] }))}
              options={[
                { value: "planned", label: "Planned" },
                { value: "active", label: "Active" },
                { value: "completed", label: "Completed" },
              ]}
              required
            />
            <FormField label="Start Date" type="date" value={form.start_date} onChange={(value) => setForm((prev) => ({ ...prev, start_date: String(value) }))} />
            <FormField label="End Date" type="date" value={form.end_date} onChange={(value) => setForm((prev) => ({ ...prev, end_date: String(value) }))} />
          </div>
          {formError && <p className="text-sm text-red-600">{formError}</p>}
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={closeForm}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Cancel")}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => { void submitForm(); }}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? tr("Saving...") : editing ? tr("Update Project") : tr("Create Project")}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(assignmentProject)}
        onClose={closeAssignmentModal}
        title={assignmentProject ? `${tr("Assign Employees To")} ${assignmentProject.name}` : tr("Assign Employees To Project")}
        size="xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Available Employees")}</h3>
              <p className="text-xs text-slate-500">
                {tr("Choose employees for")} {assignmentProject?.name || tr("this project")} {tr("from the list below.")}
              </p>
            </div>
            <div className="text-xs text-slate-500">{assignedEmployeeDrafts.length} {tr("selected")}</div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {sortedEmployees.map((employee) => {
              const employeeId = String(employee.id ?? "");
              const checked = assignmentEmployeeIds.has(employeeId);
              const fullName = employeeDisplayName(employee);
              return (
                <label key={employee.uuid} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-colors ${checked ? "border-blue-300 bg-blue-50 dark:border-blue-500/40 dark:bg-blue-500/10" : "border-slate-200 bg-white dark:border-[#2a2a3e] dark:bg-[#12121a]"}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      setAssignmentDraftIds((prev) =>
                        event.target.checked
                          ? Array.from(new Set([...prev, employeeId]))
                          : prev.filter((value) => value !== employeeId)
                      )
                    }
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">{fullName}</div>
                    <div className="mt-1 text-xs text-slate-500">{employee.job_title || tr("Employee")}</div>
                  </div>
                </label>
              );
            })}
          </div>
          {!employees.length && <div className="rounded-lg border border-dashed border-slate-200 px-4 py-5 text-sm text-slate-500 dark:border-[#2a2a3e]">{tr("No employees available yet.")}</div>}

          <div className="rounded-xl border border-slate-200 p-4 dark:border-[#2a2a3e]">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Assigned Employees")}</div>
            {assignedEmployeeDrafts.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {assignedEmployeeDrafts.map((employee) => (
                  <span key={employee.id} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-slate-200">
                    {employee.name}{employee.job_title ? ` | ${employee.job_title}` : ""}
                  </span>
                ))}
              </div>
            ) : (
              <div className="mt-2 text-sm text-slate-500">{tr("No employees assigned yet.")}</div>
            )}
          </div>

          {assignmentError && <p className="text-sm text-red-600">{assignmentError}</p>}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={closeAssignmentModal}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Cancel")}
            </button>
            <button
              type="button"
              disabled={assignmentSaving || !assignmentProject}
              onClick={() => { void submitAssignment(); }}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {assignmentSaving ? tr("Saving...") : tr("Save Assignment")}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={townshipFormOpen && Boolean(townshipProject)}
        onClose={closeTownshipManager}
        title={townshipProject ? `${tr("Manage Townships For")} ${townshipProject.name}` : tr("Manage Townships")}
        size="xl"
      >
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Standard Apartment Structure")}</div>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {tr("For this system, the recommended structure is Project -> Township -> Apartment. Create the project first, then add one or more townships under that project, and finally assign apartments to the correct township.")}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <FormField
              label="Township Code"
              value={townshipForm.code}
              onChange={(value) => setTownshipForm((prev) => ({ ...prev, code: String(value).toUpperCase() }))}
              required
            />
            <FormField
              label="Township Name"
              value={townshipForm.name}
              onChange={(value) => setTownshipForm((prev) => ({ ...prev, name: String(value) }))}
              required
            />
            <FormField
              label="Location"
              value={townshipForm.location}
              onChange={(value) => setTownshipForm((prev) => ({ ...prev, location: String(value) }))}
            />
            <FormField
              label="Status"
              type="select"
              value={townshipForm.status}
              onChange={(value) => setTownshipForm((prev) => ({ ...prev, status: String(value) as TownshipFormState["status"] }))}
              options={[
                { value: "active", label: "Active" },
                { value: "inactive", label: "Inactive" },
              ]}
              required
            />
          </div>

          <FormField
            label="Notes"
            type="textarea"
            value={townshipForm.notes}
            onChange={(value) => setTownshipForm((prev) => ({ ...prev, notes: String(value) }))}
            rows={3}
          />

          {townshipError && <p className="text-sm text-red-600">{townshipError}</p>}

          <div className="flex justify-end gap-3">
            {editingTownship ? (
              <button
                type="button"
                onClick={resetTownshipForm}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
              >
                {tr("Clear Form")}
              </button>
            ) : null}
            <button
              type="button"
              onClick={closeTownshipManager}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Close")}
            </button>
            <button
              type="button"
              disabled={townshipSaving || !townshipProject}
              onClick={() => { void submitTownship(); }}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {townshipSaving ? tr("Saving...") : editingTownship ? tr("Update Township") : tr("Add Township")}
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 dark:border-[#2a2a3e]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Townships Under This Project")}</div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {tr("Apartments should be assigned to one of these townships, not directly to the project.")}
                </p>
              </div>
              <Badge color="blue">
                {activeProjectTownships.length} {tr(activeProjectTownships.length === 1 ? "Township" : "Townships")}
              </Badge>
            </div>

            {activeProjectTownships.length ? (
              <div className="mt-4 space-y-3">
                {activeProjectTownships.map((township) => (
                  <div
                    key={township.uuid}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">
                          {township.code} - {township.name}
                        </div>
                        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                          {township.location || tr("No township location recorded")}
                        </div>
                        {township.notes ? (
                          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">{township.notes}</div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Badge color={String(township.status ?? "").trim().toLowerCase() === "inactive" ? "slate" : "emerald"}>
                          {township.status || "active"}
                        </Badge>
                        <Badge color="blue">
                          {Number(township.apartment_count ?? 0)} {tr(Number(township.apartment_count ?? 0) === 1 ? "apartment" : "apartments")}
                        </Badge>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {tr("Updated")} {toDateLabel(township.updated_at)}
                      </div>
                      {canUpdate ? <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => openTownshipEdit(township)}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700 transition-colors hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
                        >
                          {tr("Edit")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingTownshipDelete(township)}
                          className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 transition-colors hover:bg-red-100 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200 dark:hover:bg-red-500/20"
                        >
                          {tr("Delete")}
                        </button>
                      </div> : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-4 rounded-lg border border-dashed border-slate-200 px-4 py-5 text-sm text-slate-500 dark:border-[#2a2a3e]">
                {tr("No townships added yet. Add the first township now so apartments can be organized correctly.")}
              </div>
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(pendingDelete)}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => { void confirmDelete(); }}
        title={tr("Delete Project")}
        message={tr("Are you sure you want to delete this project? This delete will also sync when the device is online.")}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingTownshipDelete)}
        onClose={() => setPendingTownshipDelete(null)}
        onConfirm={() => { void confirmTownshipDelete(); }}
        title={tr("Delete Township")}
        message={tr("Are you sure you want to delete this township? Apartments should be reassigned before removing a township that is already in use.")}
      />
    </RequirePermission>
  );
}
