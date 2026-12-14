"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSelector } from "react-redux";
import RequirePermission from "@/components/auth/RequirePermission";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";
import { DocumentPreviewModal } from "@/components/documents/DocumentPreviewModal";
import { DocumentsTable } from "@/components/documents/DocumentsTable";
import { Badge } from "@/components/ui/Badge";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { PageHeader } from "@/components/ui/PageHeader";
import { db, type EmployeeRow, type EmployeeSalaryHistoryRow, type SalaryAdvanceRow, type SalaryPaymentRow } from "@/db/localDB";
import { subscribeAppEvent } from "@/lib/appEvents";
import { formatMoney, normalizeCurrency } from "@/lib/currency";
import { notifyError, notifySuccess } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import {
  documentDelete,
  documentsList,
  documentsListByReferenceLocal,
  documentUpload,
  type SystemDocumentRow,
} from "@/modules/documents/documents.repo";
import { employeeGetLocal, employeePullToLocal } from "@/modules/employees/employees.repo";
import {
  employeeSalaryHistoriesPullToLocal,
  salaryAdvancesPullToLocal,
  salaryPaymentsPullToLocal,
} from "@/modules/payroll/payroll.repo";
import { useLanguage } from "../../../context/LanguageContext";

function money(value: number, currency: string = "USD"): string {
  return formatMoney(value, normalizeCurrency(currency));
}

function toDateLabel(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "-";
  return new Date(value).toLocaleDateString();
}

function employeeDisplayName(employee: EmployeeRow | null | undefined): string {
  if (!employee) return "Employee";
  return [employee.first_name, employee.last_name].filter(Boolean).join(" ").trim() || employee.email || employee.uuid || "Employee";
}

export default function EmployeeProfilePage() {
  const params = useParams<{ uuid: string }>();
  const { tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const canUpdate = hasAnyRole(user?.roles ?? [], "Admin") || Boolean(user?.permissions?.includes("employees.update"));
  const uuid = String(params?.uuid ?? "");
  const [loading, setLoading] = useState(true);
  const [employee, setEmployee] = useState<EmployeeRow | null>(null);
  const [salaryHistory, setSalaryHistory] = useState<EmployeeSalaryHistoryRow[]>([]);
  const [payments, setPayments] = useState<SalaryPaymentRow[]>([]);
  const [advances, setAdvances] = useState<SalaryAdvanceRow[]>([]);
  const [attachments, setAttachments] = useState<SystemDocumentRow[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(false);
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const [attachmentSaving, setAttachmentSaving] = useState(false);
  const [previewRow, setPreviewRow] = useState<SystemDocumentRow | null>(null);

  const loadLocal = useCallback(async () => {
    const localEmployee = await employeeGetLocal(uuid);
    setEmployee(localEmployee ?? null);

    if (!localEmployee?.id) {
      setSalaryHistory([]);
      setPayments([]);
      setAdvances([]);
      return null;
    }

    const employeeId = Number(localEmployee.id);
    const [historyRows, paymentRows, advanceRows] = await Promise.all([
      db.employee_salary_histories.where("employee_id").equals(employeeId).toArray(),
      db.salary_payments.where("employee_id").equals(employeeId).toArray(),
      db.salary_advances.where("employee_id").equals(employeeId).toArray(),
    ]);

    setSalaryHistory(historyRows.sort((a, b) => Number(b.updated_at ?? 0) - Number(a.updated_at ?? 0)));
    setPayments(paymentRows.sort((a, b) => Number(b.updated_at ?? 0) - Number(a.updated_at ?? 0)));
    setAdvances(advanceRows.sort((a, b) => Number(b.updated_at ?? 0) - Number(a.updated_at ?? 0)));
    return localEmployee;
  }, [uuid]);

  const loadAttachments = useCallback(
    async (targetEmployee?: EmployeeRow | null, withRemotePull = false) => {
      const row = targetEmployee ?? (uuid ? await employeeGetLocal(uuid) : null);
      if (!row) {
        setAttachments([]);
        return;
      }

      setAttachmentsLoading(true);
      try {
        if (withRemotePull && typeof navigator !== "undefined" && navigator.onLine) {
          await documentsList({ module: "employee", perPage: 200 }).catch(() => undefined);
        }

        const rows = await documentsListByReferenceLocal({
          module: "employee",
          referenceId: typeof row.id === "number" ? row.id : null,
          referenceUuid: row.uuid,
        });
        setAttachments(rows);
      } finally {
        setAttachmentsLoading(false);
      }
    },
    [uuid]
  );

  const refresh = useCallback(async (showLoader = true) => {
    if (showLoader) setLoading(true);
    try {
      let localEmployee = await loadLocal();
      try {
        await Promise.all([
          employeePullToLocal(),
          employeeSalaryHistoriesPullToLocal(),
          salaryPaymentsPullToLocal(),
          salaryAdvancesPullToLocal(),
        ]);
      } catch {
        // Keep local data.
      }
      localEmployee = await loadLocal();
      await loadAttachments(localEmployee, true);
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [loadAttachments, loadLocal]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onSyncComplete = () => {
      void refresh(false);
    };
    const unsubscribeDocuments = subscribeAppEvent("documents:changed", () => {
      void loadAttachments(undefined, false);
    });
    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    return () => {
      unsubscribeDocuments();
      window.removeEventListener("sync:complete", onSyncComplete as EventListener);
    };
  }, [loadAttachments, refresh]);

  const handleAttachmentUpload = useCallback(async () => {
    if (!employee || attachmentFiles.length === 0 || attachmentSaving) return;

    setAttachmentSaving(true);
    try {
      const referenceLabel = employeeDisplayName(employee);
      const results = await Promise.allSettled(
        attachmentFiles.map((file) =>
          documentUpload({
            module: "employee",
            documentType: "employee_attachment",
            documentTypeLabel: "Employee Attachment",
            referenceId: typeof employee.id === "number" ? employee.id : 0,
            referenceUuid: employee.uuid,
            referenceLabel,
            file,
          })
        )
      );

      const failedFiles = attachmentFiles.filter((_, index) => results[index]?.status === "rejected");
      const succeeded = results.length - failedFiles.length;
      setAttachmentFiles(failedFiles);
      await loadAttachments(employee, false);

      if (failedFiles.length === 0) {
        notifySuccess(tr("Employee attachments uploaded."));
      } else if (succeeded > 0) {
        notifyError(tr("Some employee attachments could not be uploaded."));
      } else {
        notifyError(tr("Employee attachments could not be uploaded right now."));
      }
    } finally {
      setAttachmentSaving(false);
    }
  }, [attachmentFiles, attachmentSaving, employee, loadAttachments, tr]);

  const handleAttachmentDelete = useCallback(
    async (row: SystemDocumentRow) => {
      if (!window.confirm(tr(`Delete attachment ${row.file_name}?`))) return;

      try {
        await documentDelete(row.id);
        if (previewRow?.id === row.id) {
          setPreviewRow(null);
        }
        await loadAttachments(employee, false);
        notifySuccess(tr("Attachment deleted."));
      } catch (error: unknown) {
        notifyError(error instanceof Error ? tr(error.message) : tr("Failed to delete attachment."));
      }
    },
    [employee, loadAttachments, previewRow?.id, tr]
  );

  const historyColumns = useMemo<Column<EmployeeSalaryHistoryRow>[]>(
    () => [
      { key: "effective_from", label: "Effective From", render: (item) => <span>{toDateLabel(item.effective_from)}</span> },
      {
        key: "previous_salary",
        label: "Previous",
        render: (item) => (
          <span>{item.previous_salary === null ? "-" : money(Number(item.previous_salary), item.previous_salary_currency_code || "USD")}</span>
        ),
      },
      {
        key: "new_salary",
        label: "New Salary",
        render: (item) => (
          <span className="font-semibold">{item.new_salary === null ? "-" : money(Number(item.new_salary), item.new_salary_currency_code || "USD")}</span>
        ),
      },
      { key: "reason", label: "Reason", render: (item) => <span>{item.reason || "-"}</span> },
      { key: "source", label: "Source", render: (item) => <Badge color={item.source === "initial" ? "blue" : "emerald"}>{item.source || "manual"}</Badge> },
    ],
    []
  );

  const paymentColumns = useMemo<Column<SalaryPaymentRow>[]>(
    () => [
      { key: "period", label: "Period", render: (item) => <span className="font-semibold">{item.period}</span> },
      { key: "gross_salary", label: "Gross", render: (item) => money(Number(item.gross_salary ?? 0), item.salary_currency_code || "USD") },
      { key: "tax_deducted", label: "Tax", render: (item) => `${Number(item.tax_percentage ?? 0).toFixed(2)}% (${money(Number(item.tax_deducted ?? 0), item.salary_currency_code || "USD")})` },
      { key: "other_deductions", label: "Other", render: (item) => money(Number(item.other_deductions ?? 0), item.salary_currency_code || "USD") },
      { key: "net_salary", label: "Net", render: (item) => <span className="font-semibold">{money(Number(item.net_salary ?? 0), item.salary_currency_code || "USD")}</span> },
      {
        key: "net_salary_account_amount",
        label: "Payout",
        render: (item) =>
          item.net_salary_account_amount !== null && item.net_salary_account_amount !== undefined
            ? formatMoney(Number(item.net_salary_account_amount ?? 0), normalizeCurrency(item.payment_currency_code ?? item.account_currency ?? "USD"))
            : "-",
      },
      {
        key: "account_name",
        label: "Paid From",
        render: (item) => <span>{item.account_name ? `${item.account_name} (${item.payment_currency_code || item.account_currency || "USD"})` : "-"}</span>,
      },
      { key: "status", label: "Status", render: (item) => <Badge color={item.status === "paid" ? "emerald" : item.status === "cancelled" ? "red" : "blue"}>{item.status}</Badge> },
      { key: "paid_at", label: "Paid At", render: (item) => <span>{toDateLabel(item.paid_at)}</span> },
    ],
    []
  );

  const advanceColumns = useMemo<Column<SalaryAdvanceRow>[]>(
    () => [
      { key: "amount", label: "Amount", render: (item) => <span className="font-semibold">{money(Number(item.amount ?? 0), item.currency_code || "USD")}</span> },
      { key: "deducted_amount", label: "Deducted", render: (item) => <span>{money(Number(item.deducted_amount ?? 0), item.currency_code || "USD")}</span> },
      { key: "remaining_amount", label: "Remaining", render: (item) => <span className="font-semibold">{money(Number(item.remaining_amount ?? 0), item.currency_code || "USD")}</span> },
      { key: "reason", label: "Reason", render: (item) => <span>{item.reason || "-"}</span> },
      { key: "status", label: "Status", render: (item) => <Badge color={item.status === "approved" ? "emerald" : item.status === "partial_deducted" ? "blue" : item.status === "deducted" ? "purple" : item.status === "rejected" ? "red" : "amber"}>{item.status}</Badge> },
      { key: "updated_at", label: "Updated", render: (item) => <span>{toDateLabel(item.updated_at)}</span> },
    ],
    []
  );

  const paidSummary = useMemo(
    () => payments.filter((item) => item.status === "paid").reduce((sum, item) => sum + Number(item.net_salary_usd ?? 0), 0),
    [payments]
  );
  const approvedAdvances = useMemo(
    () => advances.filter((item) => item.status === "approved").length,
    [advances]
  );

  return (
    <RequirePermission permission={["employees.view", "employees.update"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader
          title={employee ? [employee.first_name, employee.last_name].filter(Boolean).join(" ").trim() || employee.first_name : "Employee Profile"}
          subtitle="Employee overview, salary history, advances, and payroll activity"
        >
          <Link
            href="/employees"
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
          >
            Back to Employees
          </Link>
        </PageHeader>

        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
            <div className="text-sm font-medium text-slate-500">Current Base Salary</div>
            <div className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">{money(Number(employee?.base_salary ?? 0), employee?.salary_currency_code || "USD")}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
            <div className="text-sm font-medium text-slate-500">Total Paid Salary (USD Eq.)</div>
            <div className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">{money(paidSummary, "USD")}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
            <div className="text-sm font-medium text-slate-500">Approved Advances</div>
            <div className="mt-2 text-3xl font-semibold text-slate-900 dark:text-white">{approvedAdvances}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
            <div className="text-sm font-medium text-slate-500">Status</div>
            <div className="mt-3">
              <Badge color={employee?.status === "resign" ? "purple" : "emerald"}>{employee?.status || "unknown"}</Badge>
            </div>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Job Title</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{employee?.job_title || "-"}</div>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Salary Type</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{employee?.salary_type || "-"}</div>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Salary Currency</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{employee?.salary_currency_code || "USD"}</div>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Email</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{employee?.email || "-"}</div>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Phone</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{employee?.phone || "-"}</div>
            </div>
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Hire Date</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{toDateLabel(employee?.hire_date)}</div>
            </div>
            <div className="md:col-span-2 xl:col-span-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Address</div>
              <div className="mt-1 text-sm text-slate-900 dark:text-white">{employee?.address || "-"}</div>
            </div>
          </div>
        </div>

        <section className="mt-8 rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{tr("Employee Attachments")}</h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {tr("Preview, download, add, and delete the files linked to this employee.")}
              </p>
            </div>
            <Badge color="blue">{tr(`${attachments.length} File${attachments.length === 1 ? "" : "s"}`)}</Badge>
          </div>

          {canUpdate ? (
            <>
              <DocumentFileDropzone
                files={attachmentFiles}
                onFilesChange={setAttachmentFiles}
                onRemoveFile={(index) => setAttachmentFiles((files) => files.filter((_, itemIndex) => itemIndex !== index))}
                onClearFiles={() => setAttachmentFiles([])}
                multiple
                disabled={!employee || attachmentSaving}
                title="Drop employee documents here"
                subtitle="Drag and drop multiple employee files, or browse from your device."
                summaryTitle="Employee Attachment Summary"
                summaryText="Each file is linked to this employee and kept offline-first until it can sync."
                summaryDetails={[
                  { label: "Files Ready", value: String(attachmentFiles.length) },
                  { label: "Mode", value: "Offline-first document storage" },
                ]}
                emptyStateText="No employee documents selected yet."
              />

              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  disabled={!employee || attachmentFiles.length === 0 || attachmentSaving}
                  onClick={handleAttachmentUpload}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {attachmentSaving ? tr("Uploading...") : tr("Upload Attachments")}
                </button>
              </div>
            </>
          ) : null}

          <div className="mt-6">
            <DocumentsTable rows={attachments} loading={attachmentsLoading} onPreview={setPreviewRow} onDelete={canUpdate ? handleAttachmentDelete : undefined} />
          </div>
        </section>

        <div className="mt-8">
          <PageHeader title="Salary History" subtitle="Every recorded base-salary change for this employee" />
          <DataTable columns={historyColumns} data={salaryHistory} loading={loading} searchKeys={["reason", "source", "changed_by_name"]} pageSize={10} compact />
        </div>

        <div className="mt-8">
          <PageHeader title="Salary Payments" subtitle="Payroll payments made for this employee" />
          <DataTable columns={paymentColumns} data={payments} loading={loading} searchKeys={["period", "status", "account_name"]} pageSize={10} compact />
        </div>

        <div className="mt-8">
          <PageHeader title="Salary Advances" subtitle="Advance requests and deductions history" />
          <DataTable columns={advanceColumns} data={advances} loading={loading} searchKeys={["reason", "status"]} pageSize={10} compact />
        </div>
      </div>
      <DocumentPreviewModal row={previewRow} onClose={() => setPreviewRow(null)} />
    </RequirePermission>
  );
}
