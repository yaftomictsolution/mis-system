"use client";

import { DataTable, type Column } from "@/components/ui/DataTable";
import type { AccountingRow } from "@/modules/accounting/accounting.repo";
import { useLanguage } from "../../../app/context/LanguageContext";

export function SalesPerformanceTable({ rows, columns }: { rows: AccountingRow[]; columns: Column<AccountingRow>[] }) {
  const { t, tr } = useLanguage();
  const text = (key: string) => t(`accounting.${key}`, key);
  const cell = (row: AccountingRow, key: string) => {
    const column = columns.find(item => item.key === key);
    return column?.render ? column.render(row) : tr(String(row[key] ?? "-"));
  };
  const summaries: Column<AccountingRow>[] = [
    { key: "sale_id", label: text("sale"), render: row => <div className="space-y-1"><p className="font-semibold [overflow-wrap:anywhere]">{cell(row, "sale_id")}</p><p className="text-xs text-slate-500">{cell(row, "sale_date")}</p></div> },
    { key: "customer", label: text("customer"), render: row => <span className="[overflow-wrap:anywhere]">{cell(row, "customer")}</span> },
    { key: "apartment", label: text("apartment"), render: row => <div className="space-y-1 [overflow-wrap:anywhere]"><p>{cell(row, "apartment")}</p><p className="text-xs text-slate-500">{text("unit")}: {cell(row, "unit")}</p></div> },
    { key: "sale_price", label: text("amount"), render: row => cell(row, "sale_price") },
    { key: "paid", label: text("companyPayments"), render: row => <div className="space-y-1"><p>{text("paid")}: {cell(row, "paid")}</p><p>{text("remaining")}: {cell(row, "remaining")}</p></div> },
    { key: "status", label: text("status"), render: row => cell(row, "status") },
  ];
  return <div data-testid="sales-performance" data-no-auto-translate="true" className="min-w-0 space-y-3">
    <p className="text-sm text-slate-500 print:hidden">{text("salesTableHelp")}</p>
    <div className="min-w-0 print:hidden">
      <DataTable data={rows} columns={summaries} searchKeys={columns.map(column => String(column.key))}
        compact noHorizontalScroll mobileStack stackAt="xl" expandableRows
        renderExpandedRow={row => <div className="min-w-0 space-y-3 text-start">
          <h4 className="font-semibold">{text("saleDetails")}: {cell(row, "sale_id")}</h4>
          <dl className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {columns.map(column => <div key={String(column.key)} className={`min-w-0 [overflow-wrap:anywhere] ${column.key === "payments" ? "sm:col-span-2 lg:col-span-3" : ""}`}>
              <dt className="text-xs font-medium text-slate-500">{column.label}</dt>
              <dd className="mt-1 text-sm text-slate-900 dark:text-slate-200">{cell(row, String(column.key))}</dd>
            </div>)}
          </dl>
        </div>} />
    </div>
    <table className="hidden w-full print:table">
      <thead><tr>{columns.map(column => <th key={String(column.key)} className="border p-2 text-start">{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={String(row.uuid || row.id || index)}>{columns.map(column => <td key={String(column.key)} className="border p-2">{cell(row, String(column.key))}</td>)}</tr>)}</tbody>
    </table>
  </div>;
}
