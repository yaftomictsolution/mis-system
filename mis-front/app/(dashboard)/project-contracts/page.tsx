"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSelector } from "react-redux";
import { BriefcaseBusiness, CreditCard, FileText, Landmark, Plus, ReceiptText } from "lucide-react";
import RequirePermission from "@/components/auth/RequirePermission";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { AccountingRequestLauncher } from "@/components/accounting/AccountingRequestLauncher";
import type {
  AccountRow,
  ApartmentRow,
  OfflineFileAttachmentRow,
  ProjectContractPaymentRow,
  ProjectContractRow,
  ProjectRow,
  TownshipRow,
  VendorRow,
} from "@/db/localDB";
import { subscribeAppEvent } from "@/lib/appEvents";
import { formatMoney, normalizeCurrency } from "@/lib/currency";
import { notifyError, notifySuccess } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import { accountsListLocal } from "@/modules/accounts/accounts.repo";
import { apartmentsListLocal } from "@/modules/apartments/apartments.repo";
import { vendorsListLocal } from "@/modules/inventories/inventories.repo";
import {
  projectContractAttachmentDelete,
  projectContractCreate,
  projectContractDelete,
  projectContractPaymentCreate,
  projectContractPaymentsListLocal,
  projectContractPaymentsPullToLocal,
  projectContractPaymentVoid,
  projectContractsListLocal,
  projectContractsPullToLocal,
  projectContractUpdate,
  PROJECT_CONTRACTS_EVENT,
  type ProjectContractInput,
} from "@/modules/project-contracts/project-contracts.repo";
import { projectsListLocal } from "@/modules/projects/projects.repo";
import { townshipsListLocal } from "@/modules/townships/townships.repo";
import { useLanguage } from "../../context/LanguageContext";

type ContractFormState = {
  contract_role: ProjectContractRow["contract_role"];
  parent_contract_uuid: string;
  project_id: string;
  township_id: string;
  apartment_id: string;
  contractor_id: string;
  contractor_name: string;
  scope_type: ProjectContractRow["scope_type"];
  scope_description: string;
  contract_amount: string;
  currency_code: "USD" | "AFN";
  retention_percent: string;
  advance_amount: string;
  progress_percent: string;
  status: ProjectContractRow["status"];
  start_date: string;
  end_date: string;
  notes: string;
  attachments: File[];
};

type PaymentFormState = {
  amount: string;
  currency_code: "USD" | "AFN";
  payment_date: string;
  payment_method: string;
  account_id: string;
  notes: string;
};

const LOCAL_PAGE_SIZE = 500;

function todayInput(): string {
  return new Date().toISOString().slice(0, 10);
}

function toDateInput(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "";
  return new Date(value).toISOString().slice(0, 10);
}

function toDateLabel(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "-";
  return new Date(value).toLocaleDateString();
}

function money(value: number, currency = "USD"): string {
  return formatMoney(Number(value || 0), normalizeCurrency(currency));
}

function humanize(value: string | null | undefined): string {
  return String(value ?? "-").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function downloadAttachment(attachment: OfflineFileAttachmentRow): void {
  const url = URL.createObjectURL(attachment.file_blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = attachment.file_name;
  link.click();
  URL.revokeObjectURL(url);
}

function createContractForm(): ContractFormState {
  return {
    contract_role: "main_contractor",
    parent_contract_uuid: "",
    project_id: "",
    township_id: "",
    apartment_id: "",
    contractor_id: "",
    contractor_name: "",
    scope_type: "project",
    scope_description: "",
    contract_amount: "",
    currency_code: "USD",
    retention_percent: "0",
    advance_amount: "0",
    progress_percent: "0",
    status: "active",
    start_date: todayInput(),
    end_date: "",
    notes: "",
    attachments: [],
  };
}

function createPaymentForm(contract?: ProjectContractRow | null): PaymentFormState {
  return {
    amount: contract ? String(contract.payable_amount || "") : "",
    currency_code: normalizeCurrency(contract?.currency_code ?? "USD"),
    payment_date: todayInput(),
    payment_method: "cash",
    account_id: "",
    notes: "",
  };
}

function contractToForm(row: ProjectContractRow): ContractFormState {
  return {
    contract_role: row.contract_role,
    parent_contract_uuid: row.parent_contract_uuid ?? "",
    project_id: row.project_id ? String(row.project_id) : "",
    township_id: row.township_id ? String(row.township_id) : "",
    apartment_id: row.apartment_id ? String(row.apartment_id) : "",
    contractor_id: row.contractor_id ? String(row.contractor_id) : "",
    contractor_name: row.contractor_name || "",
    scope_type: row.scope_type,
    scope_description: row.scope_description || "",
    contract_amount: String(row.contract_amount || ""),
    currency_code: normalizeCurrency(row.currency_code ?? "USD"),
    retention_percent: String(row.retention_percent ?? 0),
    advance_amount: String(row.advance_amount ?? 0),
    progress_percent: String(row.progress_percent ?? 0),
    status: row.status,
    start_date: toDateInput(row.start_date),
    end_date: toDateInput(row.end_date),
    notes: row.notes || "",
    attachments: [],
  };
}

function statusBadge(status: string) {
  if (status === "active") return <Badge color="emerald">active</Badge>;
  if (status === "completed") return <Badge color="blue">completed</Badge>;
  if (status === "paused") return <Badge color="amber">paused</Badge>;
  if (status === "terminated") return <Badge color="red">terminated</Badge>;
  return <Badge color="slate">draft</Badge>;
}

function contractPayload(form: ContractFormState): ProjectContractInput {
  return {
    contract_role: form.contract_role,
    parent_contract_uuid: form.parent_contract_uuid || null,
    project_id: form.project_id ? Number(form.project_id) : null,
    township_id: form.township_id ? Number(form.township_id) : null,
    apartment_id: form.apartment_id ? Number(form.apartment_id) : null,
    contractor_id: form.contractor_id ? Number(form.contractor_id) : null,
    contractor_name: form.contractor_name || null,
    scope_type: form.scope_type,
    scope_description: form.scope_description,
    contract_amount: Number(form.contract_amount || 0),
    currency_code: form.currency_code,
    retention_percent: Number(form.retention_percent || 0),
    advance_amount: Number(form.advance_amount || 0),
    progress_percent: Number(form.progress_percent || 0),
    status: form.status,
    start_date: form.start_date || null,
    end_date: form.end_date || null,
    notes: form.notes || null,
    attachments: form.attachments,
  };
}

function InfoCard({ icon, label, value, hint }: { icon: ReactNode; label: string; value: string; hint: string }) {
  const { tr } = useLanguage();
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">{tr(label)}</div>
          <div className="mt-2 text-xl font-semibold text-slate-900 dark:text-white">{value}</div>
        </div>
        <div className="rounded-xl bg-slate-100 p-3 text-slate-700 dark:bg-[#1a1a2e] dark:text-slate-200">{icon}</div>
      </div>
      <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">{tr(hint)}</p>
    </div>
  );
}

export default function ProjectContractsPage() {
  const { tr, t } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const isAdmin = hasAnyRole(user?.roles ?? [], "Admin");
  const canCreateContract = isAdmin || Boolean(
    user?.permissions?.some((permission) => ["contracts.manage", "project_contracts.create"].includes(permission)),
  );
  const canUpdateContract = isAdmin || Boolean(
    user?.permissions?.some((permission) => ["contracts.manage", "project_contracts.update"].includes(permission)),
  );
  const canDeleteContract = isAdmin || Boolean(
    user?.permissions?.some((permission) => ["contracts.manage", "project_contracts.delete"].includes(permission)),
  );
  const canPostPayment = isAdmin || Boolean(
    user?.permissions?.some((permission) => ["payments.approve", "project_contracts.pay"].includes(permission)),
  );
  const [loading, setLoading] = useState(true);
  const [contracts, setContracts] = useState<ProjectContractRow[]>([]);
  const [payments, setPayments] = useState<ProjectContractPaymentRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [townships, setTownships] = useState<TownshipRow[]>([]);
  const [apartments, setApartments] = useState<ApartmentRow[]>([]);
  const [vendors, setVendors] = useState<VendorRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectContractRow | null>(null);
  const [form, setForm] = useState<ContractFormState>(createContractForm());
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [paymentContract, setPaymentContract] = useState<ProjectContractRow | null>(null);
  const [paymentForm, setPaymentForm] = useState<PaymentFormState>(createPaymentForm());
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSaving, setPaymentSaving] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<ProjectContractRow | null>(null);
  const [pendingVoidPayment, setPendingVoidPayment] = useState<ProjectContractPaymentRow | null>(null);

  const loadLocal = useCallback(async () => {
    const [contractPage, paymentRows, projectPage, townshipPage, apartmentPage, vendorPage, accountPage] = await Promise.all([
      projectContractsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      projectContractPaymentsListLocal(),
      projectsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      townshipsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      apartmentsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      vendorsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
      accountsListLocal({ page: 1, pageSize: LOCAL_PAGE_SIZE }),
    ]);

    setContracts(contractPage.items);
    setPayments(paymentRows);
    setProjects(projectPage.items);
    setTownships(townshipPage.items);
    setApartments(apartmentPage.items);
    setVendors(vendorPage.items);
    setAccounts(accountPage.items);
  }, []);

  const refresh = useCallback(async (showLoader = true) => {
    if (showLoader) setLoading(true);
    try {
      await loadLocal();
      try {
        await Promise.all([projectContractsPullToLocal(), projectContractPaymentsPullToLocal()]);
      } catch (error) {
        console.warn("Project contract refresh fell back to local cache.", error);
      }
      await loadLocal();
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [loadLocal]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const unsubscribeContracts = subscribeAppEvent(PROJECT_CONTRACTS_EVENT, () => {
      void refresh(false);
    });
    const unsubscribeFinance = subscribeAppEvent("finance-ops:changed", () => {
      void refresh(false);
    });
    return () => {
      unsubscribeContracts();
      unsubscribeFinance();
    };
  }, [refresh]);

  const projectOptions = useMemo(() => projects.map((row) => ({ value: Number(row.id ?? 0), label: row.name })), [projects]);
  const townshipOptions = useMemo(
    () =>
      townships
        .filter((row) => !form.project_id || Number(row.project_id) === Number(form.project_id))
        .map((row) => ({ value: Number(row.id ?? 0), label: `${row.name} (${row.code})` })),
    [form.project_id, townships]
  );
  const apartmentOptions = useMemo(
    () =>
      apartments
        .filter((row) => {
          if (form.township_id) return Number(row.township_id ?? 0) === Number(form.township_id);
          if (form.project_id) return Number(row.project_id ?? 0) === Number(form.project_id);
          return true;
        })
        .map((row) => ({ value: Number(row.id ?? 0), label: `${row.apartment_code} - Unit ${row.unit_number}` })),
    [apartments, form.project_id, form.township_id]
  );
  const contractorOptions = useMemo(
    () =>
      vendors
        .filter((row) => row.status !== "inactive")
        .map((row) => ({ value: Number(row.id ?? 0), label: `${row.name}${row.partner_type ? ` (${humanize(row.partner_type)})` : ""}` })),
    [vendors]
  );
  const parentContractOptions = useMemo(
    () =>
      contracts
        .filter((row) => row.uuid !== editing?.uuid && row.contract_role === "main_contractor")
        .map((row) => ({ value: row.uuid, label: `${row.contract_number} - ${row.contractor_name}` })),
    [contracts, editing?.uuid]
  );
  const accountOptions = useMemo(
    () =>
      accounts
        .filter((row) => row.status === "active")
        .map((row) => ({
          value: Number(row.id ?? 0),
          label: `${row.name} (${row.currency}) - ${money(Number(row.current_balance || 0), row.currency)}`,
        })),
    [accounts]
  );

  const summary = useMemo(() => {
    const activeContracts = contracts.filter((row) => row.status === "active");
    return {
      contracts: contracts.length,
      active: activeContracts.length,
      amount: contracts.reduce((total, row) => total + Number(row.contract_amount || 0), 0),
      paid: contracts.reduce((total, row) => total + Number(row.paid_amount || 0), 0),
      payable: contracts.reduce((total, row) => total + Number(row.payable_amount || 0), 0),
      contractors: new Set(contracts.map((row) => row.contractor_name).filter(Boolean)).size,
    };
  }, [contracts]);

  const columns = useMemo<Column<ProjectContractRow>[]>(
    () => [
      { key: "contract_number", label: "Contract No.", render: (row) => <span className="font-semibold">{row.contract_number}</span> },
      { key: "contractor_name", label: "Contractor", render: (row) => <span>{row.contractor_name}</span> },
      { key: "project_name", label: "Project", render: (row) => <span>{row.project_name || "-"}</span> },
      { key: "scope_type", label: "Scope", render: (row) => <span>{tr(humanize(row.scope_type))}</span> },
      { key: "contract_amount", label: "Contract", render: (row) => money(row.contract_amount, row.currency_code) },
      { key: "paid_amount", label: "Paid", render: (row) => <span className="font-semibold text-emerald-600">{money(row.paid_amount, row.currency_code)}</span> },
      { key: "payable_amount", label: "Payable", render: (row) => <span className="font-semibold text-amber-600">{money(row.payable_amount, row.currency_code)}</span> },
      { key: "status", label: "Status", render: (row) => statusBadge(row.status) },
    ],
    [tr]
  );

  const openCreate = () => {
    setEditing(null);
    setForm(createContractForm());
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (row: ProjectContractRow) => {
    setEditing(row);
    setForm(contractToForm(row));
    setFormError(null);
    setFormOpen(true);
  };

  const openPayment = (row: ProjectContractRow) => {
    setPaymentContract(row);
    setPaymentForm(createPaymentForm(row));
    setPaymentError(null);
  };

  const saveContract = async () => {
    setSaving(true);
    setFormError(null);
    try {
      if (editing) {
        await projectContractUpdate(editing.uuid, contractPayload(form));
        notifySuccess(tr("Project contract updated."));
      } else {
        await projectContractCreate(contractPayload(form));
        notifySuccess(tr("Project contract created."));
      }
      setFormOpen(false);
      setEditing(null);
      setForm(createContractForm());
      await refresh(false);
    } catch (error: unknown) {
      setFormError(error instanceof Error ? error.message : "Failed to save project contract.");
    } finally {
      setSaving(false);
    }
  };

  const savePayment = async () => {
    if (!paymentContract) return;
    setPaymentSaving(true);
    setPaymentError(null);
    try {
      await projectContractPaymentCreate({
        contract_uuid: paymentContract.uuid,
        amount: Number(paymentForm.amount || 0),
        currency_code: paymentForm.currency_code,
        payment_date: paymentForm.payment_date,
        payment_method: paymentForm.payment_method,
        account_id: Number(paymentForm.account_id || 0),
        notes: paymentForm.notes || null,
      });
      notifySuccess(tr("Contractor payment posted."));
      setPaymentContract(null);
      await refresh(false);
    } catch (error: unknown) {
      setPaymentError(error instanceof Error ? error.message : "Failed to post contractor payment.");
    } finally {
      setPaymentSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    try {
      await projectContractDelete(pendingDelete.uuid);
      notifySuccess(tr("Project contract deleted."));
      setPendingDelete(null);
      await refresh(false);
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Failed to delete project contract."));
    }
  };

  const confirmVoidPayment = async () => {
    if (!pendingVoidPayment) return;
    try {
      await projectContractPaymentVoid(pendingVoidPayment.uuid);
      notifySuccess(tr("Contractor payment voided."));
      setPendingVoidPayment(null);
      await refresh(false);
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Failed to void contractor payment."));
    }
  };

  const deleteAttachment = async (contractUuid: string, attachmentId: string) => {
    try {
      await projectContractAttachmentDelete(contractUuid, attachmentId);
      notifySuccess(tr("Attachment deleted."));
      await refresh(false);
    } catch (error: unknown) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Failed to delete attachment."));
    }
  };

  const renderExpanded = (row: ProjectContractRow) => {
    const rowPayments = payments.filter((payment) => payment.contract_uuid === row.uuid);
    return (
      <div className="space-y-5 rounded-xl bg-slate-50 p-4 dark:bg-[#0a0a0f]">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tr("Township")}</div>
            <div className="mt-1 text-sm text-slate-900 dark:text-white">{row.township_name || "-"}</div>
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tr("Apartment")}</div>
            <div className="mt-1 text-sm text-slate-900 dark:text-white">{row.apartment_code || "-"}</div>
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tr("Progress")}</div>
            <div className="mt-1 text-sm text-slate-900 dark:text-white">{row.progress_percent}%</div>
          </div>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tr("Dates")}</div>
            <div className="mt-1 text-sm text-slate-900 dark:text-white">{toDateLabel(row.start_date)} - {toDateLabel(row.end_date)}</div>
          </div>
        </div>
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{tr("Scope Description")}</div>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{row.scope_description || "-"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {row.id && row.currency_code === "USD" && ["active", "completed"].includes(row.status) && <>
            {row.status === "active" && <AccountingRequestLauncher kind="contractor_advance" source={{ contract_id: row.id }} sourceLabel={row.contract_number} />}
            <AccountingRequestLauncher kind="contractor_bill" source={{ contract_id: row.id }} sourceLabel={row.contract_number} />
            <AccountingRequestLauncher kind="contractor_payment" source={{ contract_id: row.id }} sourceLabel={row.contract_number} />
            <AccountingRequestLauncher kind="retention_release" source={{ contract_id: row.id }} sourceLabel={row.contract_number} />
          </>}
          {canPostPayment ? (
            <a href="/accounting?tab=operations" className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700">{t("accounting.operations")}</a>
          ) : null}
          {canUpdateContract ? (
            <button type="button" onClick={() => openEdit(row)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-white dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#12121a]">
              {tr("Edit Contract")}
            </button>
          ) : null}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Payment History")}</h3>
            <div className="mt-2 space-y-2">
              {rowPayments.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500 dark:border-[#2a2a3e]">{tr("No contractor payments yet.")}</div>
              ) : (
                rowPayments.map((payment) => (
                  <div key={payment.uuid} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-[#2a2a3e] dark:bg-[#12121a]">
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">{payment.payment_number}</div>
                      <div className="text-xs text-slate-500">{toDateLabel(payment.payment_date)} - {payment.account_name || "-"}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">{money(payment.amount, payment.currency_code)}</div>
                      {canPostPayment && payment.status !== "void" && payment.payment_method !== "approved_accounting_request" && (
                        <button type="button" onClick={() => setPendingVoidPayment(payment)} className="text-xs font-medium text-red-600 hover:underline">
                          {tr("Void")}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Contract Attachments")}</h3>
            <div className="mt-2 space-y-2">
              {(row.attachments ?? []).length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-3 text-sm text-slate-500 dark:border-[#2a2a3e]">{tr("No contract attachments yet.")}</div>
              ) : (
                (row.attachments ?? []).map((attachment) => (
                  <div key={attachment.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-[#2a2a3e] dark:bg-[#12121a]">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">{attachment.file_name}</div>
                      <div className="text-xs text-slate-500">{toDateLabel(attachment.created_at)}</div>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => downloadAttachment(attachment)} className="text-xs font-medium text-blue-600 hover:underline">{tr("Download")}</button>
                      {canUpdateContract ? (
                        <button type="button" onClick={() => deleteAttachment(row.uuid, attachment.id)} className="text-xs font-medium text-red-600 hover:underline">{tr("Delete")}</button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <RequirePermission permission={["project_contracts.view", "project_contracts.create", "project_contracts.update", "project_contracts.delete", "project_contracts.pay", "contracts.manage", "payments.approve"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader
          title="Project Contracts"
          subtitle="Manage contractor and subcontractor agreements with finance, payable, expense, and project reporting visibility."
        >
          {canCreateContract ? (
            <button type="button" onClick={openCreate} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700">
              <Plus size={16} />
              {tr("Create Project Contract")}
            </button>
          ) : null}
        </PageHeader>

        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <InfoCard icon={<BriefcaseBusiness size={22} />} label="Contracts" value={String(summary.contracts)} hint="Total contractor and subcontractor agreements." />
          <InfoCard icon={<FileText size={22} />} label="Contract Value" value={money(summary.amount)} hint="Total contracted construction or service cost." />
          <InfoCard icon={<CreditCard size={22} />} label="Paid To Contractors" value={money(summary.paid)} hint="Payments already posted into finance." />
          <InfoCard icon={<Landmark size={22} />} label="Remaining Payable" value={money(summary.payable)} hint="Outstanding contractor payable balance." />
        </div>

        <div className="mt-6">
          <DataTable
            columns={columns}
            data={contracts}
            loading={loading}
            searchable
            expandableRows
            renderExpandedRow={renderExpanded}
            onEdit={canUpdateContract ? openEdit : undefined}
            onDelete={canDeleteContract ? setPendingDelete : undefined}
            searchKeys={["contract_number", "contractor_name", "project_name", "township_name", "apartment_code", "scope_description", "status"]}
            pageSize={10}
            mobileStack
          />
        </div>

        <Modal isOpen={formOpen} onClose={() => setFormOpen(false)} title={editing ? "Update Project Contract" : "Create Project Contract"} size="xl">
          <div className="space-y-5">
            {formError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{tr(formError)}</div>}
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Contract Role" type="select" value={form.contract_role} onChange={(value) => setForm((current) => ({ ...current, contract_role: String(value) as ContractFormState["contract_role"] }))} options={[{ value: "main_contractor", label: "Main Contractor" }, { value: "subcontractor", label: "Subcontractor" }]} required />
              <FormField label="Parent Contract" type="select" value={form.parent_contract_uuid} onChange={(value) => setForm((current) => ({ ...current, parent_contract_uuid: String(value) }))} options={parentContractOptions} placeholder="No parent contract" disabled={form.contract_role !== "subcontractor"} />
              <FormField label="Project" type="select" value={form.project_id} onChange={(value) => setForm((current) => ({ ...current, project_id: String(value), township_id: "", apartment_id: "" }))} options={projectOptions} required />
              <FormField label="Township" type="select" value={form.township_id} onChange={(value) => setForm((current) => ({ ...current, township_id: String(value), apartment_id: "" }))} options={townshipOptions} placeholder="Optional township scope" />
              <FormField label="Apartment" type="select" value={form.apartment_id} onChange={(value) => setForm((current) => ({ ...current, apartment_id: String(value) }))} options={apartmentOptions} placeholder="Optional apartment scope" />
              <FormField label="Contractor / Subcontractor" type="select" value={form.contractor_id} onChange={(value) => setForm((current) => ({ ...current, contractor_id: String(value), contractor_name: vendors.find((vendor) => Number(vendor.id) === Number(value))?.name ?? current.contractor_name }))} options={contractorOptions} required />
              <FormField label="Scope Type" type="select" value={form.scope_type} onChange={(value) => setForm((current) => ({ ...current, scope_type: String(value) as ContractFormState["scope_type"] }))} options={[{ value: "project", label: "Project" }, { value: "township", label: "Township" }, { value: "apartment", label: "Apartment" }, { value: "service", label: "Service" }]} required />
              <FormField label="Contract Amount" type="number" value={form.contract_amount} onChange={(value) => setForm((current) => ({ ...current, contract_amount: String(value) }))} required />
              <FormField label="Currency" type="select" value={form.currency_code} onChange={(value) => setForm((current) => ({ ...current, currency_code: String(value) as "USD" | "AFN" }))} options={[{ value: "USD", label: "USD" }, { value: "AFN", label: "AFN" }]} />
              <FormField label="Retention %" type="number" value={form.retention_percent} onChange={(value) => setForm((current) => ({ ...current, retention_percent: String(value) }))} />
              <FormField label="Advance Amount" type="number" value={form.advance_amount} onChange={(value) => setForm((current) => ({ ...current, advance_amount: String(value) }))} />
              <FormField label="Progress %" type="number" value={form.progress_percent} onChange={(value) => setForm((current) => ({ ...current, progress_percent: String(value) }))} />
              <FormField label="Status" type="select" value={form.status} onChange={(value) => setForm((current) => ({ ...current, status: String(value) as ContractFormState["status"] }))} options={[{ value: "draft", label: "Draft" }, { value: "active", label: "Active" }, { value: "paused", label: "Paused" }, { value: "completed", label: "Completed" }, { value: "terminated", label: "Terminated" }]} />
              <FormField label="Start Date" type="date" value={form.start_date} onChange={(value) => setForm((current) => ({ ...current, start_date: String(value) }))} />
              <FormField label="End Date" type="date" value={form.end_date} onChange={(value) => setForm((current) => ({ ...current, end_date: String(value) }))} />
            </div>
            <FormField label="Scope Description" type="textarea" value={form.scope_description} onChange={(value) => setForm((current) => ({ ...current, scope_description: String(value) }))} required rows={4} />
            <FormField label="Notes" type="textarea" value={form.notes} onChange={(value) => setForm((current) => ({ ...current, notes: String(value) }))} rows={3} />
            <DocumentFileDropzone
              files={form.attachments}
              onFilesChange={(files) => setForm((current) => ({ ...current, attachments: files }))}
              onRemoveFile={(index) => setForm((current) => ({ ...current, attachments: current.attachments.filter((_, itemIndex) => itemIndex !== index) }))}
              onClearFiles={() => setForm((current) => ({ ...current, attachments: [] }))}
              multiple
              title="Drop contract documents here"
              subtitle="Attach signed contracts, BOQ files, invoices, site photos, or completion reports."
              summaryTitle="Contract Attachment Summary"
              summaryText="Files are stored offline-first and remain attached to this contract record."
              summaryDetails={[{ label: "Files Ready", value: String(form.attachments.length) }]}
              emptyStateText="No contract documents selected yet."
            />
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" onClick={() => setFormOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]">{tr("Cancel")}</button>
              <button type="button" disabled={saving} onClick={saveContract} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">{saving ? tr("Saving...") : tr("Save Contract")}</button>
            </div>
          </div>
        </Modal>

        <Modal isOpen={Boolean(paymentContract)} onClose={() => setPaymentContract(null)} title="Post Contractor Payment" size="lg">
          <div className="space-y-5">
            {paymentContract && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
                <div className="font-semibold text-slate-900 dark:text-white">{paymentContract.contract_number} - {paymentContract.contractor_name}</div>
                <div className="mt-1 text-slate-500">{tr("Remaining Payable")}: {money(paymentContract.payable_amount, paymentContract.currency_code)}</div>
              </div>
            )}
            {paymentError && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{tr(paymentError)}</div>}
            <div className="grid gap-4 md:grid-cols-2">
              <FormField label="Payment Amount" type="number" value={paymentForm.amount} onChange={(value) => setPaymentForm((current) => ({ ...current, amount: String(value) }))} required />
              <FormField label="Currency" type="select" value={paymentForm.currency_code} onChange={(value) => setPaymentForm((current) => ({ ...current, currency_code: String(value) as "USD" | "AFN" }))} options={[{ value: "USD", label: "USD" }, { value: "AFN", label: "AFN" }]} />
              <FormField label="Payment Date" type="date" value={paymentForm.payment_date} onChange={(value) => setPaymentForm((current) => ({ ...current, payment_date: String(value) }))} required />
              <FormField label="Payment Account" type="select" value={paymentForm.account_id} onChange={(value) => setPaymentForm((current) => ({ ...current, account_id: String(value) }))} options={accountOptions} required />
              <FormField label="Payment Method" value={paymentForm.payment_method} onChange={(value) => setPaymentForm((current) => ({ ...current, payment_method: String(value) }))} />
            </div>
            <FormField label="Notes" type="textarea" value={paymentForm.notes} onChange={(value) => setPaymentForm((current) => ({ ...current, notes: String(value) }))} rows={3} />
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
              <ReceiptText className="mb-2 h-5 w-5" />
              {tr("Posting this payment creates an account outflow, contractor expense, and reduces the project contract payable.")}
            </div>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setPaymentContract(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]">{tr("Cancel")}</button>
              <button type="button" disabled={paymentSaving} onClick={savePayment} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60">{paymentSaving ? tr("Posting...") : tr("Post Payment")}</button>
            </div>
          </div>
        </Modal>

        <ConfirmDialog
          isOpen={Boolean(pendingDelete)}
          title="Delete Project Contract"
          message={pendingDelete ? `Delete ${pendingDelete.contract_number}? Contracts with payments cannot be deleted.` : ""}
          confirmLabel="Delete"
          onConfirm={confirmDelete}
          onClose={() => setPendingDelete(null)}
        />
        <ConfirmDialog
          isOpen={Boolean(pendingVoidPayment)}
          title="Void Contractor Payment"
          message={pendingVoidPayment ? `Void payment ${pendingVoidPayment.payment_number}? This removes the account outflow and linked expense preview.` : ""}
          confirmLabel="Void Payment"
          onConfirm={confirmVoidPayment}
          onClose={() => setPendingVoidPayment(null)}
        />
      </div>
    </RequirePermission>
  );
}
