"use client";

import { useLanguage } from "../../../app/context/LanguageContext";
import type { AccountingRow, AccountingWorkspace } from "@/modules/accounting/accounting.repo";

export function AccountingRequestDetails({ row, workspace }: { row: AccountingRow; workspace: AccountingWorkspace }) {
  const { t } = useLanguage();
  const label = (key: string) => t(`accounting.${key}`, key);
  const payload = row.payload as AccountingRow | undefined;
  if (!payload) return null;
  const name = (rows: AccountingRow[] | undefined, id: unknown, key = "name") => String(rows?.find(item => Number(item.id) === Number(id))?.[key] || id || "-");
  const fields: Array<[string, unknown]> = [
    ["amount", payload.amount_usd], ["project", payload.project_id && name(workspace.projects, payload.project_id)],
    ["township", payload.township_id && name(workspace.townships, payload.township_id)], ["phase", payload.phase], ["building", payload.building],
    ["category", payload.cost_category && label(String(payload.cost_category))],
    ["apartment", payload.apartment_id && name(workspace.apartments, payload.apartment_id, "apartment_code")],
    ["sale", payload.apartment_sale_id && name(workspace.sales, payload.apartment_sale_id, "sale_id")],
    ["contract", payload.contract_id && name(workspace.contracts, payload.contract_id, "contract_number")],
    ["paymentAccount", payload.account_id && name(workspace.accounts, payload.account_id)],
    ["project_cost", payload.source_operation_id && name(workspace.operations, payload.source_operation_id, "reference")],
    ["expense", payload.expense_id && name(workspace.expenses_register, payload.expense_id, "expense_number")],
    ["account", payload.expense_account_id && name(workspace.ledger_accounts, payload.expense_account_id)],
    ["expenseLedger", payload.expense_ledger],
    ["materials", payload.material_id && name(workspace.materials, payload.material_id)], ["warehouse", payload.warehouse_id && name(workspace.warehouses, payload.warehouse_id)],
    ["periods", payload.period_id && name(workspace.periods, payload.period_id)],
    ["keysReturned", typeof payload.keys_returned === "boolean" ? label(payload.keys_returned ? "yes" : "no") : null],
  ];
  const expense = payload.expense_details as AccountingRow | undefined;
  if (expense) fields.push(["amount", `${expense.amount} ${expense.currency}`], ["paymentAccount", expense.account], ["recipient", expense.recipient], ["date", expense.date]);
  const contract = payload.contract_details as AccountingRow | undefined;
  if (contract) fields.push(["contract", contract.contract], ["recipient", contract.contractor], ["amount", `${contract.amount} ${contract.currency}`], ["retention", contract.retention], ["advance", contract.advance]);
  return <section className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
    <h3 className="font-semibold">{label("requestDetails")}</h3>
    <dl className="grid gap-4 sm:grid-cols-2">{fields.filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== false && value !== 0).map(([key, value], index) => <div key={`${key}-${index}`}><dt className="text-xs text-slate-500">{label(key)}</dt><dd className="break-words font-medium">{String(value)}</dd></div>)}</dl>
    {Array.isArray(payload.lines) && <table className="w-full text-start text-sm"><thead><tr>{["account", "debit", "credit"].map(key => <th key={key} className="p-2 text-start">{label(key)}</th>)}</tr></thead><tbody>{(payload.lines as AccountingRow[]).map((line, index) => <tr key={index}><td className="p-2">{name(workspace.ledger_accounts, line.ledger_account_id)}</td><td>{String(line.debit || "0")}</td><td>{String(line.credit || "0")}</td></tr>)}</tbody></table>}
  </section>;
}
