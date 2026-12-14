"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSelector } from "react-redux";
import { BadgeDollarSign, FileText, Landmark, Plus, ReceiptText, Wallet } from "lucide-react";
import RequirePermission from "@/components/auth/RequirePermission";
import { DocumentFileDropzone } from "@/components/documents/DocumentFileDropzone";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/PageHeader";
import { downloadAccountingEvidence } from "@/modules/accounting/accounting.repo";
import { subscribeAppEvent } from "@/lib/appEvents";
import { formatMoney, normalizeCurrency } from "@/lib/currency";
import { notifyError, notifySuccess } from "@/lib/notify";
import { hasAnyRole } from "@/lib/permissions";
import type { RootState } from "@/store/store";
import type {
  AccountRow,
  ExpenseCategoryRow,
  ExpenseRow,
  OfflineFileAttachmentRow,
  ReceivablePayableRow,
} from "@/db/localDB";
import {
  accountsListLocal,
  accountsPullToLocal,
  accountTransactionsPullToLocal,
} from "@/modules/accounts/accounts.repo";
import {
  ensureDefaultExpenseCategories,
  expenseCategoriesPullToLocal,
  expenseCategoryCreate,
  expenseCategoryDelete,
  expenseCategoryListLocal,
  expenseCategoryUpdate,
  expenseCreate,
  expenseDelete,
  expenseListLocal,
  expensesPullToLocal,
  expenseUpdate,
  expenseLedgerOptions,
  receivablePayableCreate,
  receivablePayableDelete,
  receivablePayableListLocal,
  receivablePayablesPullToLocal,
  receivablePayableUpdate,
} from "@/modules/finance-ops/finance-ops.repo";
import { useLanguage } from "../../context/LanguageContext";

type FinanceTab = "expenses" | "categories" | "receivables-payables";

type DeleteTarget =
  | { kind: "expense"; uuid: string; label: string }
  | { kind: "category"; uuid: string; label: string }
  | { kind: "receivable-payable"; uuid: string; label: string };

type ExpenseFormState = {
  expense_date: string;
  amount: string;
  currency_code: "USD" | "AFN";
  account_uuid: string;
  expense_category_uuid: string;
  expense_description: string;
  money_recipient: string;
  attachments: File[];
};

type CategoryFormState = {
  name: string;
  description: string;
  is_active: "yes" | "no";
  ledger_account_code: string;
};

type ReceivablePayableFormState = {
  entry_type: "receivable" | "payable";
  person_company_name: string;
  amount: string;
  currency_code: "USD" | "AFN";
  due_date: string;
  payment_status: string;
  notes: string;
};

function todayInput(): string {
  return new Date().toISOString().slice(0, 10);
}

function toInputDate(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return todayInput();
  return new Date(value).toISOString().slice(0, 10);
}

function formatDate(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "-";
  return new Date(value).toLocaleDateString();
}

function formatAmount(amount: number, currency: string): string {
  return formatMoney(Number(amount || 0), normalizeCurrency(currency));
}

function downloadAttachment(attachment: OfflineFileAttachmentRow): void {
  const url = URL.createObjectURL(attachment.file_blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = attachment.file_name;
  link.click();
  URL.revokeObjectURL(url);
}

function createExpenseFormState(): ExpenseFormState {
  return {
    expense_date: todayInput(),
    amount: "",
    currency_code: "USD",
    account_uuid: "",
    expense_category_uuid: "",
    expense_description: "",
    money_recipient: "",
    attachments: [],
  };
}

function createCategoryFormState(): CategoryFormState {
  return {
    name: "",
    description: "",
    is_active: "yes",
    ledger_account_code: "5900",
  };
}

function createReceivablePayableFormState(): ReceivablePayableFormState {
  return {
    entry_type: "receivable",
    person_company_name: "",
    amount: "",
    currency_code: "USD",
    due_date: todayInput(),
    payment_status: "pending",
    notes: "",
  };
}

function sumByCurrency(rows: Array<{ amount: number; currency_code: string }>): string {
  const totals = rows.reduce<Record<string, number>>((accumulator, row) => {
    const currency = normalizeCurrency(row.currency_code);
    accumulator[currency] = Number(((accumulator[currency] ?? 0) + Number(row.amount || 0)).toFixed(2));
    return accumulator;
  }, {});

  const parts = Object.entries(totals).map(([currency, amount]) => formatAmount(amount, currency));
  return parts.length > 0 ? parts.join(" | ") : formatAmount(0, "USD");
}

function statusBadgeColor(value: string): "amber" | "blue" | "emerald" | "purple" | "red" | "slate" {
  const normalized = value.trim().toLowerCase();
  if (["paid", "recorded", "active", "cleared"].includes(normalized)) return "emerald";
  if (["pending", "partial", "draft", "unpaid"].includes(normalized)) return "amber";
  if (["receivable"].includes(normalized)) return "blue";
  if (["payable"].includes(normalized)) return "purple";
  if (["overdue", "cancelled", "inactive"].includes(normalized)) return "red";
  return "slate";
}

function InfoCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  hint: string;
}) {
  const { tr } = useLanguage();

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 dark:text-slate-400">
            {tr(label)}
          </div>
          <div className="mt-2 text-xl font-semibold text-slate-900 dark:text-white">{value}</div>
        </div>
        <div className="rounded-xl bg-slate-100 p-3 text-slate-700 dark:bg-[#1a1a2e] dark:text-slate-200">{icon}</div>
      </div>
      <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">{tr(hint)}</p>
    </div>
  );
}

export default function ExpensesPage() {
  const { tr, t } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const isAdmin = hasAnyRole(user?.roles ?? [], "Admin");
  const canCreate = isAdmin || ["accounts.create", "accounting.manage"].some(permission => user?.permissions?.includes(permission));
  const canUpdate = isAdmin || ["accounts.update", "accounting.manage"].some(permission => user?.permissions?.includes(permission));
  const [activeTab, setActiveTab] = useState<FinanceTab>("expenses");
  const [loading, setLoading] = useState(true);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryRow[]>([]);
  const [ledgerOptions, setLedgerOptions] = useState<Array<{ code: string; name: string }>>([]);
  const [receivablePayables, setReceivablePayables] = useState<ReceivablePayableRow[]>([]);

  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseRow | null>(null);
  const [expenseForm, setExpenseForm] = useState<ExpenseFormState>(createExpenseFormState());
  const [expenseSaving, setExpenseSaving] = useState(false);
  const [expenseError, setExpenseError] = useState<string | null>(null);

  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<ExpenseCategoryRow | null>(null);
  const [categoryForm, setCategoryForm] = useState<CategoryFormState>(createCategoryFormState());
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<ReceivablePayableRow | null>(null);
  const [entryForm, setEntryForm] = useState<ReceivablePayableFormState>(createReceivablePayableFormState());
  const [entrySaving, setEntrySaving] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);

  const [pendingDelete, setPendingDelete] = useState<DeleteTarget | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await ensureDefaultExpenseCategories();
      const loadCachedFinanceData = async () => {
        const [categoryPage, expensePage, entryPage, accountPage] = await Promise.all([
          expenseCategoryListLocal({ page: 1, pageSize: 500 }),
          expenseListLocal({ page: 1, pageSize: 500 }),
          receivablePayableListLocal({ page: 1, pageSize: 500 }),
          accountsListLocal({ page: 1, pageSize: 500 }),
        ]);

        setCategories(categoryPage.items);
        setLedgerOptions(await expenseLedgerOptions());
        setExpenses(expensePage.items);
        setReceivablePayables(entryPage.items);
        setAccounts(accountPage.items);
      };

      // Render IndexedDB immediately instead of blocking the payment-account selector on
      // the potentially much larger account-transaction history pull.
      await loadCachedFinanceData();
      if (typeof navigator !== "undefined" && navigator.onLine) {
        await Promise.allSettled([
          expenseCategoriesPullToLocal(),
          expensesPullToLocal(),
          receivablePayablesPullToLocal(),
          accountsPullToLocal(),
        ]);
        await loadCachedFinanceData();

        try {
          await accountTransactionsPullToLocal();
          await loadCachedFinanceData();
        } catch {
          // Account balances and expense records remain usable from the refreshed cache.
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const unsubscribeFinance = subscribeAppEvent("finance-ops:changed", () => {
      void refresh();
    });
    const unsubscribeAccounts = subscribeAppEvent("accounts:changed", () => {
      void refresh();
    });
    const onSyncComplete = () => {
      void refresh();
    };

    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    return () => {
      unsubscribeFinance();
      unsubscribeAccounts();
      window.removeEventListener("sync:complete", onSyncComplete as EventListener);
    };
  }, [refresh]);

  const categoryOptions = useMemo(
    () =>
      categories
        .filter((row) => row.is_active || row.uuid === editingExpense?.expense_category_uuid)
        .map((row) => ({ value: row.uuid, label: row.name })),
    [categories, editingExpense?.expense_category_uuid]
  );

  const accountOptions = useMemo(
    () =>
      accounts
        .filter(
          (row) =>
            String(row.status).toLowerCase() === "active" &&
            normalizeCurrency(row.currency) === expenseForm.currency_code
        )
        .map((row) => ({
          value: row.uuid,
          label: `${row.name} (${normalizeCurrency(row.currency)}) - ${formatAmount(row.current_balance, row.currency)}`,
        })),
    [accounts, expenseForm.currency_code]
  );

  const categoryUsageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const expense of expenses) {
      const uuid = String(expense.expense_category_uuid ?? "").trim();
      if (!uuid) continue;
      counts.set(uuid, (counts.get(uuid) ?? 0) + 1);
    }
    return counts;
  }, [expenses]);

  const metrics = useMemo(() => {
    const openReceivables = receivablePayables.filter(
      (row) => row.entry_type === "receivable" && !["paid", "cleared"].includes(row.payment_status)
    );
    const openPayables = receivablePayables.filter(
      (row) => row.entry_type === "payable" && !["paid", "cleared"].includes(row.payment_status)
    );

    return {
      totalExpenses: sumByCurrency(expenses.map((row) => ({ amount: row.amount, currency_code: row.currency_code }))),
      openReceivables: sumByCurrency(openReceivables.map((row) => ({ amount: row.amount, currency_code: row.currency_code }))),
      openPayables: sumByCurrency(openPayables.map((row) => ({ amount: row.amount, currency_code: row.currency_code }))),
    };
  }, [expenses, receivablePayables]);

  const expenseColumns = useMemo<Column<ExpenseRow>[]>(
    () => [
      { key: "expense_number", label: "Expense Number" },
      {
        key: "expense_date",
        label: "Date",
        render: (row) => <span>{formatDate(row.expense_date)}</span>,
      },
      { key: "expense_category_name", label: "Expense Type" },
      { key: "account_name", label: "Payment Account" },
      { key: "approval_status", label: t("accounting.status"), render: row => <Badge color={row.account_transaction_uuid ? "emerald" : row.approval_status === "rejected" ? "red" : "amber"}>{t(`accounting.${row.account_transaction_uuid ? "paidStatus" : row.approval_status === "rejected" ? "rejected" : "waitingApproval"}`)}</Badge> },
      { key: "money_recipient", label: "Money Recipient" },
      {
        key: "amount",
        label: "Amount",
        render: (row) => <span>{formatAmount(row.amount, row.currency_code)}</span>,
      },
      {
        key: "attachments",
        label: "Receipt / Invoice",
        render: (row) => <span>{tr(`${Math.max(row.attachments?.length ?? 0, row.evidence_files?.length ?? 0)} file(s)`)}</span>,
      },
    ],
    [tr, t]
  );

  const categoryColumns = useMemo<Column<ExpenseCategoryRow>[]>(
    () => [
      { key: "name", label: "Category" },
      {
        key: "is_active",
        label: "Status",
        render: (row) => <Badge color={row.is_active ? "emerald" : "slate"}>{row.is_active ? "Active" : "Inactive"}</Badge>,
      },
      {
        key: "usage",
        label: "Used By",
        render: (row) => <span>{tr(`${categoryUsageCounts.get(row.uuid) ?? 0} expense(s)`)}</span>,
      },
    ],
    [categoryUsageCounts, tr]
  );

  const receivablePayableColumns = useMemo<Column<ReceivablePayableRow>[]>(
    () => [
      { key: "entry_number", label: "Entry Number" },
      {
        key: "entry_type",
        label: "Type",
        render: (row) => <Badge color={statusBadgeColor(row.entry_type)}>{row.entry_type}</Badge>,
      },
      { key: "person_company_name", label: "Person or Company Name" },
      {
        key: "due_date",
        label: "Due Date",
        render: (row) => <span>{formatDate(row.due_date)}</span>,
      },
      {
        key: "amount",
        label: "Amount",
        render: (row) => <span>{formatAmount(row.amount, row.currency_code)}</span>,
      },
      {
        key: "payment_status",
        label: "Payment Status",
        render: (row) => <Badge color={statusBadgeColor(row.payment_status)}>{row.payment_status.replaceAll("_", " ")}</Badge>,
      },
    ],
    []
  );

  const openExpenseModal = useCallback((row?: ExpenseRow | null) => {
    setEditingExpense(row ?? null);
    setExpenseError(null);
    setExpenseForm(
      row
        ? {
            expense_date: toInputDate(row.expense_date),
            amount: String(row.amount ?? ""),
            currency_code: normalizeCurrency(row.currency_code ?? "USD"),
            account_uuid: String(row.account_uuid ?? ""),
            expense_category_uuid: String(row.expense_category_uuid ?? ""),
            expense_description: row.expense_description ?? "",
            money_recipient: row.money_recipient ?? "",
            attachments: [],
          }
        : createExpenseFormState()
    );
    setExpenseModalOpen(true);
  }, []);

  const openCategoryModal = useCallback((row?: ExpenseCategoryRow | null) => {
    setEditingCategory(row ?? null);
    setCategoryError(null);
    setCategoryForm(
      row
        ? {
            name: row.name,
            description: row.description ?? "",
            is_active: row.is_active ? "yes" : "no",
            ledger_account_code: row.ledger_account_code || "5900",
          }
        : createCategoryFormState()
    );
    setCategoryModalOpen(true);
  }, []);

  const openEntryModal = useCallback((row?: ReceivablePayableRow | null) => {
    setEditingEntry(row ?? null);
    setEntryError(null);
    setEntryForm(
      row
        ? {
            entry_type: row.entry_type,
            person_company_name: row.person_company_name,
            amount: String(row.amount ?? ""),
            currency_code: normalizeCurrency(row.currency_code ?? "USD"),
            due_date: toInputDate(row.due_date),
            payment_status: row.payment_status || "pending",
            notes: row.notes ?? "",
          }
        : createReceivablePayableFormState()
    );
    setEntryModalOpen(true);
  }, []);

  const saveExpense = useCallback(async () => {
    const amount = Number(expenseForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setExpenseError(tr("Expense amount must be greater than zero."));
      return;
    }
    if (!expenseForm.attachments.length && !(editingExpense?.evidence_uuids?.length)) {
      setExpenseError(t("accounting.expenseEvidenceRequired"));
      return;
    }
    const selectedAccount = accounts.find((row) => row.uuid === expenseForm.account_uuid);
    if (!selectedAccount) {
      setExpenseError(tr("Payment account is required for an expense."));
      return;
    }

    setExpenseSaving(true);
    setExpenseError(null);
    try {
      if (editingExpense) {
        await expenseUpdate(editingExpense.uuid, {
          expense_date: expenseForm.expense_date,
          amount,
          currency_code: expenseForm.currency_code,
          account_id: selectedAccount.id,
          account_uuid: selectedAccount.uuid,
          expense_category_uuid: expenseForm.expense_category_uuid || null,
          expense_description: expenseForm.expense_description,
          money_recipient: expenseForm.money_recipient,
          attachments: expenseForm.attachments,
        });
        notifySuccess(t("accounting.expenseUpdatedSubmitted"));
      } else {
        await expenseCreate({
          expense_date: expenseForm.expense_date,
          amount,
          currency_code: expenseForm.currency_code,
          account_id: selectedAccount.id,
          account_uuid: selectedAccount.uuid,
          expense_category_uuid: expenseForm.expense_category_uuid || null,
          expense_description: expenseForm.expense_description,
          money_recipient: expenseForm.money_recipient,
          attachments: expenseForm.attachments,
        });
        notifySuccess(t("accounting.expenseSubmitted"));
      }

      setExpenseModalOpen(false);
      setEditingExpense(null);
      setExpenseForm(createExpenseFormState());
      await refresh();
    } catch (error) {
      setExpenseError(error instanceof Error ? tr(error.message) : tr("Failed to save expense."));
    } finally {
      setExpenseSaving(false);
    }
  }, [accounts, editingExpense, expenseForm, refresh, tr, t]);

  const saveCategory = useCallback(async () => {
    if (!categoryForm.name.trim()) {
      setCategoryError(tr("Category name is required."));
      return;
    }

    setCategorySaving(true);
    setCategoryError(null);
    try {
      if (editingCategory) {
        await expenseCategoryUpdate(editingCategory.uuid, {
          name: categoryForm.name,
          description: categoryForm.description,
          is_active: categoryForm.is_active === "yes",
          ledger_account_code: categoryForm.ledger_account_code || null,
        });
        notifySuccess(tr("Expense category updated successfully."));
      } else {
        await expenseCategoryCreate({
          name: categoryForm.name,
          description: categoryForm.description,
          is_active: categoryForm.is_active === "yes",
          ledger_account_code: categoryForm.ledger_account_code || null,
        });
        notifySuccess(tr("Expense category created successfully."));
      }

      setCategoryModalOpen(false);
      setEditingCategory(null);
      setCategoryForm(createCategoryFormState());
      await refresh();
    } catch (error) {
      setCategoryError(error instanceof Error ? tr(error.message) : tr("Failed to save expense category."));
    } finally {
      setCategorySaving(false);
    }
  }, [categoryForm, editingCategory, refresh, tr]);

  const saveEntry = useCallback(async () => {
    const amount = Number(entryForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setEntryError(tr("Amount must be greater than zero."));
      return;
    }

    setEntrySaving(true);
    setEntryError(null);
    try {
      if (editingEntry) {
        await receivablePayableUpdate(editingEntry.uuid, {
          entry_type: entryForm.entry_type,
          person_company_name: entryForm.person_company_name,
          amount,
          currency_code: entryForm.currency_code,
          due_date: entryForm.due_date,
          payment_status: entryForm.payment_status,
          notes: entryForm.notes,
        });
        notifySuccess(tr("Receivable / payable entry updated successfully."));
      } else {
        await receivablePayableCreate({
          entry_type: entryForm.entry_type,
          person_company_name: entryForm.person_company_name,
          amount,
          currency_code: entryForm.currency_code,
          due_date: entryForm.due_date,
          payment_status: entryForm.payment_status,
          notes: entryForm.notes,
        });
        notifySuccess(tr("Receivable / payable entry created successfully."));
      }

      setEntryModalOpen(false);
      setEditingEntry(null);
      setEntryForm(createReceivablePayableFormState());
      await refresh();
    } catch (error) {
      setEntryError(error instanceof Error ? tr(error.message) : tr("Failed to save receivable / payable entry."));
    } finally {
      setEntrySaving(false);
    }
  }, [editingEntry, entryForm, refresh, tr]);

  const handleDeleteConfirm = useCallback(async () => {
    if (!pendingDelete) return;

    try {
      if (pendingDelete.kind === "expense") {
        await expenseDelete(pendingDelete.uuid);
        notifySuccess(tr("Expense deleted successfully."));
      } else if (pendingDelete.kind === "category") {
        await expenseCategoryDelete(pendingDelete.uuid);
        notifySuccess(tr("Expense category deleted successfully."));
      } else {
        await receivablePayableDelete(pendingDelete.uuid);
        notifySuccess(tr("Receivable / payable entry deleted successfully."));
      }

      await refresh();
    } catch (error) {
      notifyError(error instanceof Error ? tr(error.message) : tr("Delete failed."));
    }
  }, [pendingDelete, refresh, tr]);

  return (
    <RequirePermission permission={["accounts.view", "accounts.create", "accounts.update", "accounting.view", "accounting.manage"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader
          title="Expenses & Dues"
          subtitle="Offline-first operating expenses, expense categories, and receivables / payables that stay usable even when the connection drops."
        >
          <div className="flex flex-wrap gap-3">
            {activeTab === "expenses" && canCreate ? (
              <button
                type="button"
                onClick={() => openExpenseModal()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
              >
                <Plus size={16} />
                {tr("Add Expense")}
              </button>
            ) : null}
            {activeTab === "categories" && canCreate ? (
              <button
                type="button"
                onClick={() => openCategoryModal()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
              >
                <Plus size={16} />
                {tr("Add Category")}
              </button>
            ) : null}
            {activeTab === "receivables-payables" && canCreate ? (
              <button
                type="button"
                onClick={() => openEntryModal()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
              >
                <Plus size={16} />
                {tr("Add Entry")}
              </button>
            ) : null}
          </div>
        </PageHeader>

        <div className="grid gap-4 md:grid-cols-3">
          <InfoCard
            icon={<ReceiptText className="h-5 w-5" />}
            label="Recorded Expenses"
            value={metrics.totalExpenses}
            hint="Combined expense totals stored in your offline-first local register."
          />
          <InfoCard
            icon={<Wallet className="h-5 w-5" />}
            label="Open Receivables"
            value={metrics.openReceivables}
            hint="Pending money owed to the company, still visible and searchable offline."
          />
          <InfoCard
            icon={<Landmark className="h-5 w-5" />}
            label="Open Payables"
            value={metrics.openPayables}
            hint="Pending money the company still needs to pay out, tracked locally first."
          />
        </div>

        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
          <div className="flex flex-wrap gap-2">
            {[
              { key: "expenses" as const, label: "Expenses", icon: <BadgeDollarSign size={16} /> },
              { key: "categories" as const, label: "Expense Categories", icon: <FileText size={16} /> },
              { key: "receivables-payables" as const, label: "Receivables & Payables", icon: <Wallet size={16} /> },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium transition ${
                  activeTab === tab.key
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-[#2a2a3e] dark:bg-[#0a0a0f] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
                }`}
              >
                {tab.icon}
                {tr(tab.label)}
              </button>
            ))}
          </div>

          <div className="mt-6">
            {activeTab === "expenses" && <p className="mb-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-950/20 dark:text-blue-200">{t("accounting.expensePending")} {(isAdmin || user?.permissions.includes("accounting.view")) && <a href="/accounting?tab=operations" className="ms-2 underline">{t("accounting.operations")}</a>}</p>}
            {activeTab === "expenses" ? (
              <DataTable
                columns={expenseColumns}
                data={expenses}
                loading={loading}
                compact
                searchable
                mobileStack
                pageSize={12}
                searchKeys={[
                  "expense_number",
                  "expense_category_name",
                  "account_name",
                  "expense_description",
                  "money_recipient",
                  "currency_code",
                ]}
                expandableRows
                renderExpandedRow={(row) => (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {tr("Expense Details")}
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">{tr("Recipient:")}</span>{" "}
                        {row.money_recipient || "-"}
                      </p>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">{tr("Category:")}</span>{" "}
                        {row.expense_category_name || tr("Uncategorized")}
                      </p>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">{tr("Payment Account:")}</span>{" "}
                        {row.account_name || "-"}
                      </p>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">{tr("Description:")}</span>{" "}
                        {row.expense_description || "-"}
                      </p>
                    </div>
                    <div className="space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {tr("Receipt / Invoice Attachments")}
                      </div>
                      {row.evidence_files?.length ? (
                        <div className="flex flex-wrap gap-2">
                          {row.evidence_files.map(file => <button key={file.uuid} type="button" data-row-click-ignore="true" className="rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700" onClick={() => { void downloadAccountingEvidence(file.uuid).catch(error => notifyError(error instanceof Error ? tr(error.message) : tr("Download failed"))); }}>{tr("Download")} {file.file_name}</button>)}
                        </div>
                      ) : Array.isArray(row.attachments) && row.attachments.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {row.attachments.map((attachment) => (
                            <button
                              key={attachment.id}
                              type="button"
                              data-row-click-ignore="true"
                              onClick={() => downloadAttachment(attachment)}
                              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
                            >
                              {tr("Download")} {attachment.file_name}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-sm text-slate-500 dark:text-slate-400">{tr("No attachments stored for this expense.")}</p>
                      )}
                      {row.rejection_reason && <p className="text-sm text-red-600">{t("accounting.rejectionReason")}: {row.rejection_reason}</p>}
                    </div>
                  </div>
                )}
                onEdit={canUpdate ? (row) => { if (!row.account_transaction_uuid) openExpenseModal(row); } : undefined}
                canDelete={row => !row.account_transaction_uuid}
                onDelete={canUpdate ? (row) =>
                  setPendingDelete({
                    kind: "expense",
                    uuid: row.uuid,
                    label: row.expense_number || row.money_recipient || "expense",
                  })
                : undefined}
              />
            ) : null}

            {activeTab === "categories" ? (
              <DataTable
                columns={categoryColumns}
                data={categories}
                loading={loading}
                compact
                searchable
                mobileStack
                pageSize={12}
                searchKeys={["name", "description"]}
                expandableRows
                renderExpandedRow={(row) => (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {tr("Category Notes")}
                      </div>
                      <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">{row.description || tr("No description added.")}</p>
                    </div>
                    <div>
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {tr("Usage Summary")}
                      </div>
                      <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">
                        {tr(`This category is used by ${categoryUsageCounts.get(row.uuid) ?? 0} recorded expense(s).`)}
                      </p>
                    </div>
                  </div>
                )}
                onEdit={canUpdate ? (row) => openCategoryModal(row) : undefined}
                onDelete={canUpdate ? (row) =>
                  setPendingDelete({
                    kind: "category",
                    uuid: row.uuid,
                    label: row.name,
                  })
                : undefined}
              />
            ) : null}

            {activeTab === "receivables-payables" ? (
              <DataTable
                columns={receivablePayableColumns}
                data={receivablePayables}
                loading={loading}
                compact
                searchable
                mobileStack
                pageSize={12}
                searchKeys={["entry_number", "entry_type", "person_company_name", "payment_status", "notes"]}
                expandableRows
                renderExpandedRow={(row) => (
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {tr("Entry Details")}
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">{tr("Due Date:")}</span> {formatDate(row.due_date)}
                      </p>
                      <p className="text-sm text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">{tr("Amount:")}</span> {formatAmount(row.amount, row.currency_code)}
                      </p>
                    </div>
                    <div className="space-y-2">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {tr("Notes")}
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300">{row.notes || tr("No notes added.")}</p>
                    </div>
                  </div>
                )}
                onEdit={canUpdate ? (row) => openEntryModal(row) : undefined}
                onDelete={canUpdate ? (row) =>
                  setPendingDelete({
                    kind: "receivable-payable",
                    uuid: row.uuid,
                    label: row.entry_number || row.person_company_name,
                  })
                : undefined}
              />
            ) : null}
          </div>
        </div>

        <Modal
          isOpen={expenseModalOpen}
          onClose={() => {
            setExpenseModalOpen(false);
            setEditingExpense(null);
            setExpenseError(null);
          }}
          title={editingExpense ? tr("Update Expense") : tr("Record Expense")}
          size="lg"
        >
          <div className="grid gap-4 md:grid-cols-2">
            <FormField
              label="Expense Date"
              type="date"
              value={expenseForm.expense_date}
              onChange={(value) => setExpenseForm((current) => ({ ...current, expense_date: String(value) }))}
              required
            />
            <FormField
              label="Amount"
              type="number"
              value={expenseForm.amount}
              onChange={(value) => setExpenseForm((current) => ({ ...current, amount: String(value) }))}
              placeholder="0.00"
              required
            />
            <FormField
              label="Currency"
              type="select"
              value={expenseForm.currency_code}
              onChange={(value) =>
                setExpenseForm((current) => ({
                  ...current,
                  currency_code: value === "AFN" ? "AFN" : "USD",
                  account_uuid: "",
                }))
              }
              options={[
                { value: "USD", label: "USD" },
                { value: "AFN", label: "AFN" },
              ]}
            />
            <FormField
              label="Payment Account"
              type="select"
              value={expenseForm.account_uuid}
              onChange={(value) => setExpenseForm((current) => ({ ...current, account_uuid: String(value) }))}
              options={accountOptions}
              placeholder={
                accountOptions.length > 0
                  ? "Select the account that will pay this expense"
                  : `No active ${expenseForm.currency_code} account is available`
              }
              required
            />
            <FormField
              label="Expense Type"
              type="select"
              value={expenseForm.expense_category_uuid}
              onChange={(value) => setExpenseForm((current) => ({ ...current, expense_category_uuid: String(value) }))}
              options={categoryOptions}
              placeholder="Select an expense category"
            />
            <FormField
              label="Money Recipient"
              value={expenseForm.money_recipient}
              onChange={(value) => setExpenseForm((current) => ({ ...current, money_recipient: String(value) }))}
              placeholder="Person or company receiving the money"
              required
            />
          </div>

          <div className="mt-4">
            <FormField
              label="Expense Description"
              type="textarea"
              value={expenseForm.expense_description}
              onChange={(value) => setExpenseForm((current) => ({ ...current, expense_description: String(value) }))}
              placeholder="Describe the expense purpose or context"
              rows={4}
            />
          </div>

          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#2a2a3e] dark:bg-[#0a0a0f]">
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{tr("Receipt / Invoice Attachments")}</h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {t("accounting.expenseAttachmentsHelp")}
              </p>
              {editingExpense && Array.isArray(editingExpense.attachments) && editingExpense.attachments.length > 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {tr("Existing stored files:")} {editingExpense.attachments.length}. {tr("New files added here will be appended to the existing set.")}
                </p>
              ) : null}
            </div>
            <DocumentFileDropzone
              files={expenseForm.attachments}
              onFilesChange={(files) => setExpenseForm((current) => ({ ...current, attachments: files }))}
              onRemoveFile={(index) =>
                setExpenseForm((current) => ({
                  ...current,
                  attachments: current.attachments.filter((_, attachmentIndex) => attachmentIndex !== index),
                }))
              }
              onClearFiles={() => setExpenseForm((current) => ({ ...current, attachments: [] }))}
              disabled={expenseSaving}
              summaryTitle="Attachment Summary"
              summaryText="Each file is kept individually so it can be downloaded later from the expense record."
              summaryDetails={[
                { label: "Files Ready", value: String(expenseForm.attachments.length) },
                { label: "Mode", value: "Offline-first local storage" },
              ]}
            />
          </div>

          {expenseError ? <p className="mt-4 text-sm text-red-600">{expenseError}</p> : null}

          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setExpenseModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Cancel")}
            </button>
            <button
              type="button"
              onClick={saveExpense}
              disabled={expenseSaving}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {expenseSaving ? tr("Saving...") : t("accounting.submitApproval")}
            </button>
          </div>
        </Modal>

        <Modal
          isOpen={categoryModalOpen}
          onClose={() => {
            setCategoryModalOpen(false);
            setEditingCategory(null);
            setCategoryError(null);
          }}
          title={editingCategory ? tr("Update Expense Category") : tr("Create Expense Category")}
          size="md"
        >
          <div className="grid gap-4">
            <FormField
              label="Category Name"
              value={categoryForm.name}
              onChange={(value) => setCategoryForm((current) => ({ ...current, name: String(value) }))}
              placeholder="Office Rent"
              required
            />
            <FormField
              label="Status"
              type="select"
              value={categoryForm.is_active}
              onChange={(value) =>
                setCategoryForm((current) => ({
                  ...current,
                  is_active: value === "no" ? "no" : "yes",
                }))
              }
              options={[
                { value: "yes", label: "Active" },
                { value: "no", label: "Inactive" },
              ]}
            />
            <FormField
              label={t("accounting.expenseLedger")}
              type="select"
              value={categoryForm.ledger_account_code}
              onChange={value => setCategoryForm(current => ({ ...current, ledger_account_code: String(value) }))}
              options={ledgerOptions.length ? ledgerOptions.map(row => ({ value: row.code, label: `${row.code} - ${tr(row.name)}` })) : [{ value: "5900", label: t("accounting.expenseLedgerDefault") }]}
            />
            <FormField
              label="Description"
              type="textarea"
              value={categoryForm.description}
              onChange={(value) => setCategoryForm((current) => ({ ...current, description: String(value) }))}
              placeholder="Optional details about when this category should be used"
              rows={4}
            />
          </div>

          {categoryError ? <p className="mt-4 text-sm text-red-600">{categoryError}</p> : null}

          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setCategoryModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Cancel")}
            </button>
            <button
              type="button"
              onClick={saveCategory}
              disabled={categorySaving}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {categorySaving ? tr("Saving...") : editingCategory ? tr("Update Category") : tr("Save Category")}
            </button>
          </div>
        </Modal>

        <Modal
          isOpen={entryModalOpen}
          onClose={() => {
            setEntryModalOpen(false);
            setEditingEntry(null);
            setEntryError(null);
          }}
          title={editingEntry ? tr("Update Receivable / Payable") : tr("Create Receivable / Payable")}
          size="md"
        >
          <div className="grid gap-4 md:grid-cols-2">
            <FormField
              label="Entry Type"
              type="select"
              value={entryForm.entry_type}
              onChange={(value) =>
                setEntryForm((current) => ({
                  ...current,
                  entry_type: value === "payable" ? "payable" : "receivable",
                }))
              }
              options={[
                { value: "receivable", label: "Receivable" },
                { value: "payable", label: "Payable" },
              ]}
              required
            />
            <FormField
              label="Person or Company Name"
              value={entryForm.person_company_name}
              onChange={(value) =>
                setEntryForm((current) => ({ ...current, person_company_name: String(value) }))
              }
              placeholder="Customer, vendor, or company name"
              required
            />
            <FormField
              label="Amount"
              type="number"
              value={entryForm.amount}
              onChange={(value) => setEntryForm((current) => ({ ...current, amount: String(value) }))}
              placeholder="0.00"
              required
            />
            <FormField
              label="Currency"
              type="select"
              value={entryForm.currency_code}
              onChange={(value) =>
                setEntryForm((current) => ({
                  ...current,
                  currency_code: value === "AFN" ? "AFN" : "USD",
                }))
              }
              options={[
                { value: "USD", label: "USD" },
                { value: "AFN", label: "AFN" },
              ]}
            />
            <FormField
              label="Due Date"
              type="date"
              value={entryForm.due_date}
              onChange={(value) => setEntryForm((current) => ({ ...current, due_date: String(value) }))}
              required
            />
            <FormField
              label="Payment Status"
              type="select"
              value={entryForm.payment_status}
              onChange={(value) => setEntryForm((current) => ({ ...current, payment_status: String(value) }))}
              options={[
                { value: "pending", label: "Pending" },
                { value: "partial", label: "Partial" },
                { value: "paid", label: "Paid" },
                { value: "overdue", label: "Overdue" },
              ]}
              required
            />
          </div>

          <div className="mt-4">
            <FormField
              label="Notes"
              type="textarea"
              value={entryForm.notes}
              onChange={(value) => setEntryForm((current) => ({ ...current, notes: String(value) }))}
              placeholder="Optional context for this receivable or payable entry"
              rows={4}
            />
          </div>

          {entryError ? <p className="mt-4 text-sm text-red-600">{entryError}</p> : null}

          <div className="mt-6 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setEntryModalOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
            >
              {tr("Cancel")}
            </button>
            <button
              type="button"
              onClick={saveEntry}
              disabled={entrySaving}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {entrySaving ? tr("Saving...") : editingEntry ? tr("Update Entry") : tr("Save Entry")}
            </button>
          </div>
        </Modal>

        <ConfirmDialog
          isOpen={Boolean(pendingDelete)}
          onClose={() => setPendingDelete(null)}
          onConfirm={() => {
            void handleDeleteConfirm();
          }}
          title={tr("Delete Record")}
          message={
            pendingDelete
              ? `${tr("Are you sure you want to delete")} ${pendingDelete.label}? ${tr("This action updates the offline cache immediately.")}`
              : ""
          }
        />
      </div>
    </RequirePermission>
  );
}
