"use client";

import LetterheadPrintShell from "@/components/print/LetterheadPrintShell";
import type { ReportTableColumn, ReportTableRow } from "@/modules/reports/reports.types";
import type { ReportBundle } from "@/modules/reports/reports.types";
import { formatCellValue, formatDateTimeLabel } from "@/modules/reports/reports.utils";
import { useLanguage } from "../../../app/context/LanguageContext";

type Props = {
  bundle: ReportBundle;
};

const DARI_TEXT_MAP: Record<string, string> = {
  "Apartment Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u0622\u067e\u0627\u0631\u062a\u0645\u0627\u0646",
  "Customer Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u0645\u0634\u062a\u0631\u06cc\u0627\u0646",
  "Sales Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u0641\u0631\u0648\u0634",
  "Installment Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u0627\u0642\u0633\u0627\u0637",
  "Document Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u0627\u0633\u0646\u0627\u062f",
  "CRM Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc CRM",
  "Employee Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u06a9\u0627\u0631\u0645\u0646\u062f\u0627\u0646",
  "Payroll Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u062d\u0642\u0648\u0642",
  "Account Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u062d\u0633\u0627\u0628\u0627\u062a",
  "Project Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u067e\u0631\u0648\u0698\u0647",
  "Inventory Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u0627\u0646\u0628\u0627\u0631",
  "Material Request Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u062f\u0631\u062e\u0648\u0627\u0633\u062a \u0645\u0648\u0627\u062f",
  "Purchase Request Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u062f\u0631\u062e\u0648\u0627\u0633\u062a \u062e\u0631\u06cc\u062f",
  "Asset Request Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u062f\u0631\u062e\u0648\u0627\u0633\u062a \u062f\u0627\u0631\u0627\u06cc\u06cc",
  "Rental Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u06a9\u0631\u0627\u06cc\u0647",
  "Rental Payment Reports": "\u0631\u0627\u067e\u0648\u0631\u0647\u0627\u06cc \u067e\u0631\u062f\u0627\u062e\u062a \u06a9\u0631\u0627\u06cc\u0647",
  "Apartment Records": "\u062b\u0628\u062a \u0622\u067e\u0627\u0631\u062a\u0645\u0627\u0646",
  "Customer Register": "\u0628\u0627\u06cc\u06af\u0627\u0646\u06cc \u0645\u0634\u062a\u0631\u06cc\u0627\u0646",
  "Apartment Sales": "\u0641\u0631\u0648\u0634 \u0622\u067e\u0627\u0631\u062a\u0645\u0627\u0646",
  "Installment Ledger": "\u062f\u0641\u062a\u0631 \u0627\u0642\u0633\u0627\u0637",
  "Document Register": "\u062b\u0628\u062a \u0627\u0633\u0646\u0627\u062f",
  "CRM Messages": "\u067e\u06cc\u0627\u0645\u200c\u0647\u0627\u06cc CRM",
  "Employee Register": "\u062b\u0628\u062a \u06a9\u0627\u0631\u0645\u0646\u062f\u0627\u0646",
  "Payroll Ledger": "\u062f\u0641\u062a\u0631 \u062d\u0642\u0648\u0642",
  "Account Transactions": "\u062a\u0631\u0627\u06a9\u0646\u0634\u200c\u0647\u0627\u06cc \u062d\u0633\u0627\u0628",
  "Projects": "\u067e\u0631\u0648\u0698\u0647\u200c\u0647\u0627",
  "Movement History": "\u062a\u0627\u0631\u06cc\u062e\u0686\u0647 \u062d\u0631\u06a9\u062a",
  "Material Requests": "\u062f\u0631\u062e\u0648\u0627\u0633\u062a\u200c\u0647\u0627\u06cc \u0645\u0648\u0627\u062f",
  "Purchase Requests": "\u062f\u0631\u062e\u0648\u0627\u0633\u062a\u200c\u0647\u0627\u06cc \u062e\u0631\u06cc\u062f",
  "Asset Requests": "\u062f\u0631\u062e\u0648\u0627\u0633\u062a\u200c\u0647\u0627\u06cc \u062f\u0627\u0631\u0627\u06cc\u06cc",
  "Rental Contracts": "\u0642\u0631\u0627\u0631\u062f\u0627\u062f\u0647\u0627\u06cc \u06a9\u0631\u0627\u06cc\u0647",
  "Rental Payments": "\u067e\u0631\u062f\u0627\u062e\u062a\u200c\u0647\u0627\u06cc \u06a9\u0631\u0627\u06cc\u0647",
  "Revenue, Cost, and Profit Summary": "\u062e\u0644\u0627\u0635\u0647 \u0639\u0627\u06cc\u062f\u060c \u0647\u0632\u06cc\u0646\u0647 \u0648 \u0633\u0648\u062f",
  "Balance Summary By Currency": "\u062e\u0644\u0627\u0635\u0647 \u0628\u0627\u0644\u0627\u0646\u0633 \u0628\u0631 \u0627\u0633\u0627\u0633 \u0627\u0631\u0632",
  "Balance By Account": "\u0628\u0627\u0644\u0627\u0646\u0633 \u0628\u0631 \u0627\u0633\u0627\u0633 \u062d\u0633\u0627\u0628",
  "Expense Register": "\u062b\u0628\u062a \u0645\u0635\u0627\u0631\u0641",
  "Receivables & Payables": "\u0637\u0644\u0628\u06a9\u0627\u0631\u06cc \u0648 \u0628\u062f\u0647\u06a9\u0627\u0631\u06cc",
  "Report Metrics": "\u0634\u0627\u062e\u0635\u200c\u0647\u0627\u06cc \u0631\u0627\u067e\u0648\u0631",
  "Date": "\u062a\u0627\u0631\u06cc\u062e",
  "Amount": "\u0645\u0628\u0644\u063a",
  "Status": "\u0648\u0636\u0639\u06cc\u062a",
  "Account": "\u062d\u0633\u0627\u0628",
  "Accounts": "\u062d\u0633\u0627\u0628\u200c\u0647\u0627",
  "Currency": "\u0627\u0631\u0632",
  "Opening Balance": "\u0628\u0627\u0644\u0627\u0646\u0633 \u0622\u063a\u0627\u0632\u06cc",
  "Closing Balance": "\u0628\u0627\u0644\u0627\u0646\u0633 \u062e\u062a\u0645\u06cc",
  "Inflow": "\u0648\u0631\u0648\u062f\u06cc",
  "Outflow": "\u062e\u0631\u0648\u062c\u06cc",
  "Metric": "\u0634\u0627\u062e\u0635",
  "Source": "\u0645\u0646\u0628\u0639",
  "Expense Number": "\u0634\u0645\u0627\u0631\u0647 \u0645\u0635\u0631\u0641",
  "Expense Type": "\u0646\u0648\u0639 \u0645\u0635\u0631\u0641",
  "Money Recipient": "\u062f\u0631\u06cc\u0627\u0641\u062a\u200c\u06a9\u0646\u0646\u062f\u0647 \u067e\u0648\u0644",
  "Attachments": "\u0636\u0645\u0627\u06cc\u0645",
  "Entry Number": "\u0634\u0645\u0627\u0631\u0647 \u0631\u06a9\u0648\u0631\u062f",
  "Type": "\u0646\u0648\u0639",
  "Person / Company": "\u0634\u062e\u0635 / \u0634\u0631\u06a9\u062a",
  "Payment Status": "\u0648\u0636\u0639\u06cc\u062a \u067e\u0631\u062f\u0627\u062e\u062a",
  "Apartment Code": "\u06a9\u062f \u0622\u067e\u0627\u0631\u062a\u0645\u0627\u0646",
  "Project": "\u067e\u0631\u0648\u0698\u0647",
  "Unit": "\u06cc\u0648\u0646\u06cc\u062a",
  "Floor": "\u0637\u0628\u0642\u0647",
  "Usage Type": "\u0646\u0648\u0639 \u06a9\u0627\u0631\u0628\u0631\u062f",
  "Customer": "\u0645\u0634\u062a\u0631\u06cc",
  "Phone": "\u062a\u0644\u0641\u0648\u0646",
  "Province": "\u0648\u0644\u0627\u06cc\u062a",
  "Representative": "\u0646\u0645\u0627\u06cc\u0646\u062f\u0647",
  "Updated": "\u0628\u0647\u200c\u0631\u0648\u0632 \u0634\u062f\u0647",
  "Sale ID": "\u0634\u0645\u0627\u0631\u0647 \u0641\u0631\u0648\u0634",
  "Sale Date": "\u062a\u0627\u0631\u06cc\u062e \u0641\u0631\u0648\u0634",
  "Payment Type": "\u0646\u0648\u0639 \u067e\u0631\u062f\u0627\u062e\u062a",
  "Net Price": "\u0642\u06cc\u0645\u062a \u062e\u0627\u0644\u0635",
  "Paid": "\u067e\u0631\u062f\u0627\u062e\u062a \u0634\u062f\u0647",
  "Remaining": "\u0628\u0627\u0642\u06cc\u0645\u0627\u0646\u062f\u0647",
  "Deed": "\u0633\u0646\u062f",
  "Installment No": "\u0634\u0645\u0627\u0631\u0647 \u0642\u0633\u0637",
  "Paid Date": "\u062a\u0627\u0631\u06cc\u062e \u067e\u0631\u062f\u0627\u062e\u062a",
  "Module": "\u0645\u0627\u0698\u0648\u0644",
  "Reference": "\u0645\u0631\u062c\u0639",
  "File Name": "\u0646\u0627\u0645 \u0641\u0627\u06cc\u0644",
  "Expiry Date": "\u062a\u0627\u0631\u06cc\u062e \u0627\u0646\u0642\u0636\u0627",
  "Updated At": "\u0648\u0642\u062a \u0628\u0647\u200c\u0631\u0648\u0632\u0631\u0633\u0627\u0646\u06cc",
  "Customer Name": "\u0646\u0627\u0645 \u0645\u0634\u062a\u0631\u06cc",
  "Channel": "\u06a9\u0627\u0646\u0627\u0644",
  "Message Type": "\u0646\u0648\u0639 \u067e\u06cc\u0627\u0645",
  "Created": "\u0627\u06cc\u062c\u0627\u062f \u0634\u062f\u0647",
  "Sent At": "\u0648\u0642\u062a \u0627\u0631\u0633\u0627\u0644",
  "Employee": "\u06a9\u0627\u0631\u0645\u0646\u062f",
  "Job Title": "\u0639\u0646\u0648\u0627\u0646 \u0648\u0638\u06cc\u0641\u0647",
  "Base Salary": "\u0645\u0639\u0627\u0634 \u0627\u0633\u0627\u0633\u06cc",
  "Hire Date": "\u062a\u0627\u0631\u06cc\u062e \u0627\u0633\u062a\u062e\u062f\u0627\u0645",
  "Period": "\u062f\u0648\u0631\u0647",
  "Gross": "\u0646\u0627\u062e\u0627\u0644\u0635",
  "Tax": "\u0645\u0627\u0644\u06cc\u0647",
  "Net": "\u062e\u0627\u0644\u0635",
  "Paid At": "\u0648\u0642\u062a \u067e\u0631\u062f\u0627\u062e\u062a",
  "Direction": "\u0633\u0645\u062a",
  "USD Value": "\u0627\u0631\u0632\u0634 \u062f\u0644\u0627\u0631\u06cc",
  "Reference Type": "\u0646\u0648\u0639 \u0645\u0631\u062c\u0639",
  "Description": "\u062a\u0648\u0636\u06cc\u062d",
  "Payment Method": "\u0631\u0648\u0634 \u067e\u0631\u062f\u0627\u062e\u062a",
  "Name": "\u0646\u0627\u0645",
  "Manager": "\u0645\u062f\u06cc\u0631",
  "Start Date": "\u062a\u0627\u0631\u06cc\u062e \u0634\u0631\u0648\u0639",
  "End Date": "\u062a\u0627\u0631\u06cc\u062e \u062e\u062a\u0645",
  "Total Budget": "\u0628\u0648\u062f\u062c\u0647 \u06a9\u0644",
  "Remaining Budget": "\u0628\u0648\u062f\u062c\u0647 \u0628\u0627\u0642\u06cc",
  "Warehouse": "\u0627\u0646\u0628\u0627\u0631",
  "Movement Type": "\u0646\u0648\u0639 \u062d\u0631\u06a9\u062a",
  "Material": "\u0645\u0648\u0627\u062f",
  "Quantity": "\u0645\u0642\u062f\u0627\u0631",
  "Request No": "\u0634\u0645\u0627\u0631\u0647 \u062f\u0631\u062e\u0648\u0627\u0633\u062a",
  "Requested By": "\u062f\u0631\u062e\u0648\u0627\u0633\u062a \u0634\u062f\u0647 \u062a\u0648\u0633\u0637",
  "Approval Status": "\u0648\u0636\u0639\u06cc\u062a \u062a\u0627\u06cc\u06cc\u062f",
  "Issue Status": "\u0648\u0636\u0639\u06cc\u062a \u0627\u062c\u0631\u0627",
  "Requested At": "\u0648\u0642\u062a \u062f\u0631\u062e\u0648\u0627\u0633\u062a",
  "Purchase No": "\u0634\u0645\u0627\u0631\u0647 \u062e\u0631\u06cc\u062f",
  "Request Type": "\u0646\u0648\u0639 \u062f\u0631\u062e\u0648\u0627\u0633\u062a",
  "Vendor": "\u062a\u0647\u06cc\u0647\u200c\u06a9\u0646\u0646\u062f\u0647",
  "Total Estimate": "\u0628\u0631\u0622\u0648\u0631\u062f \u06a9\u0644",
  "Receive Status": "\u0648\u0636\u0639\u06cc\u062a \u062f\u0631\u06cc\u0627\u0641\u062a",
  "Asset": "\u062f\u0627\u0631\u0627\u06cc\u06cc",
  "Requested Qty": "\u0645\u0642\u062f\u0627\u0631 \u062f\u0631\u062e\u0648\u0627\u0633\u062a\u06cc",
  "Allocated Qty": "\u0645\u0642\u062f\u0627\u0631 \u062a\u062e\u0635\u06cc\u0635 \u06cc\u0627\u0641\u062a\u0647",
  "Tenant": "\u0645\u0633\u062a\u0627\u062c\u0631",
  "Apartment": "\u0622\u067e\u0627\u0631\u062a\u0645\u0627\u0646",
  "Contract Start": "\u0634\u0631\u0648\u0639 \u0642\u0631\u0627\u0631\u062f\u0627\u062f",
  "Contract End": "\u062e\u062a\u0645 \u0642\u0631\u0627\u0631\u062f\u0627\u062f",
  "Monthly Rent": "\u06a9\u0631\u0627\u06cc\u0647 \u0645\u0627\u0647\u0627\u0646\u0647",
  "Advance Status": "\u0648\u0636\u0639\u06cc\u062a \u067e\u06cc\u0634\u200c\u067e\u0631\u062f\u0627\u062e\u062a",
  "Bill No": "\u0634\u0645\u0627\u0631\u0647 \u0628\u0644",
  "Rental": "\u06a9\u0631\u0627\u06cc\u0647",
  "Amount Due": "\u0645\u0628\u0644\u063a \u0642\u0627\u0628\u0644 \u067e\u0631\u062f\u0627\u062e\u062a",
  "Amount Paid": "\u0645\u0628\u0644\u063a \u067e\u0631\u062f\u0627\u062e\u062a \u0634\u062f\u0647",
  "All available dates": "\u062a\u0645\u0627\u0645 \u062a\u0627\u0631\u06cc\u062e\u200c\u0647\u0627\u06cc \u0645\u0648\u062c\u0648\u062f",
  "Offline-first expense entries that contribute directly to outcome and profitability.": "\u0631\u06a9\u0648\u0631\u062f\u0647\u0627\u06cc \u0645\u0635\u0627\u0631\u0641 \u0622\u0641\u0644\u0627\u06cc\u0646-\u0627\u0648\u0644 \u06a9\u0647 \u0628\u0647 \u0635\u0648\u0631\u062a \u0645\u0633\u062a\u0642\u06cc\u0645 \u0628\u0631 \u062e\u0631\u0648\u062c\u06cc \u0648 \u0633\u0648\u062f\u0622\u0648\u0631\u06cc \u0627\u062b\u0631 \u0645\u06cc\u200c\u06af\u0630\u0627\u0631\u062f.",
  "Due items captured in the offline-first finance register for follow-up and cash planning.": "\u0645\u0648\u0627\u0631\u062f \u0633\u0631\u0631\u0633\u06cc\u062f \u0634\u062f\u0647 \u062f\u0631 \u062b\u0628\u062a \u0645\u0627\u0644\u06cc \u0622\u0641\u0644\u0627\u06cc\u0646-\u0627\u0648\u0644 \u0628\u0631\u0627\u06cc \u067e\u06cc\u06af\u06cc\u0631\u06cc \u0648 \u0628\u0631\u0646\u0627\u0645\u0647\u200c\u0631\u06cc\u0632\u06cc \u0646\u0642\u062f\u06cc.",
};

const DARI_STATUS_MAP: Record<string, string> = {
  active: "\u0641\u0639\u0627\u0644",
  inactive: "\u063a\u06cc\u0631\u0641\u0639\u0627\u0644",
  available: "\u0642\u0627\u0628\u0644 \u062f\u0633\u062a\u0631\u0633",
  sold: "\u0641\u0631\u0648\u062e\u062a\u0647 \u0634\u062f\u0647",
  rented: "\u0628\u0647 \u06a9\u0631\u0627\u06cc\u0647 \u062f\u0627\u062f\u0647 \u0634\u062f\u0647",
  reserved: "\u0631\u0632\u0631\u0641",
  company_use: "\u0627\u0633\u062a\u0641\u0627\u062f\u0647 \u0634\u0631\u06a9\u062a",
  pending: "\u062f\u0631 \u0627\u0646\u062a\u0638\u0627\u0631",
  approved: "\u062a\u0627\u06cc\u06cc\u062f \u0634\u062f\u0647",
  rejected: "\u0631\u062f \u0634\u062f\u0647",
  completed: "\u062a\u06a9\u0645\u06cc\u0644 \u0634\u062f\u0647",
  cancelled: "\u0644\u063a\u0648 \u0634\u062f\u0647",
  partial: "\u0628\u062e\u0634\u06cc",
  paid: "\u067e\u0631\u062f\u0627\u062e\u062a \u0634\u062f\u0647",
  overdue: "\u0633\u0631\u0631\u0633\u06cc\u062f \u0634\u062f\u0647",
  posted: "\u062b\u0628\u062a \u0634\u062f\u0647",
  cleared: "\u062a\u0633\u0648\u06cc\u0647 \u0634\u062f\u0647",
  receivable: "\u0637\u0644\u0628\u06a9\u0627\u0631\u06cc",
  payable: "\u0628\u062f\u0647\u06a9\u0627\u0631\u06cc",
  in: "\u0648\u0631\u0648\u062f",
  out: "\u062e\u0631\u0648\u062c",
};

function translateScopeLabel(value: string, isDari: boolean): string {
  if (!isDari) return value;

  return value
    .replace("All available dates", "\u062a\u0645\u0627\u0645 \u062a\u0627\u0631\u06cc\u062e\u200c\u0647\u0627\u06cc \u0645\u0648\u062c\u0648\u062f")
    .replace("From ", "\u0627\u0632 ")
    .replace("Until ", "\u062a\u0627 ")
    .replace(" to ", " \u062a\u0627 ")
    .replace("Account: ", "\u062d\u0633\u0627\u0628: ");
}

function translatePrintText(value: string, isDari: boolean): string {
  if (!isDari) return value;
  return DARI_TEXT_MAP[value] ?? translateScopeLabel(value, true);
}

function translateStatusText(value: string, isDari: boolean): string {
  if (!isDari) return value;
  const normalized = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  return DARI_STATUS_MAP[normalized] ?? value;
}

function formatPrintCellValue(row: ReportTableRow, column: ReportTableColumn, isDari: boolean): string {
  const rendered = formatCellValue(row, column);
  if (!isDari) return rendered;
  if ((column.kind ?? "text") === "status") {
    return translateStatusText(rendered, true);
  }
  return translatePrintText(rendered, true);
}

export default function ModuleReportPrintView({ bundle }: Props) {
  const { isDari, t } = useLanguage();
  const title = translatePrintText(bundle.title, isDari);
  const scopeLabel = translateScopeLabel(bundle.scopeLabel, isDari);


  return (
    <LetterheadPrintShell
      title={title}
      subtitle={`${scopeLabel} | ${t("generated", "Generated")} ${formatDateTimeLabel(bundle.generatedAt)}`}
      pinFooterToPage
      contentClassName="px-[14mm] pb-[8mm] pt-[10mm]"
    >
      <div className="space-y-6 text-black">
        <div className="mt-10 grid gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-black/80 bg-white/85 p-4">
            <div className="text-[15px] font-bold">{t("reportSummary", "Report Summary")}</div>
            <div className="mt-2 space-y-2 text-[13px] leading-6">
              <p><span className="font-bold">{t("report", "Report")}:</span> {title}</p>
              <p><span className="font-bold">{t("period", "Period")}:</span> {scopeLabel}</p>
              <p><span className="font-bold">{t("generated", "Generated")}:</span> {formatDateTimeLabel(bundle.generatedAt)}</p>
              <p><span className="font-bold">{t("mode", "Mode")}:</span> {t("offlineSnapshot", "Offline-first cached report snapshot")}</p>
            </div>
          </div>
          <div className="rounded-xl border border-black/80 bg-white/85 p-4">
            <div className="text-[15px] font-bold">{t("reportMetrics", "Report Metrics")}</div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {bundle.metrics.map((metric) => (
                <div key={metric.label} className="rounded-lg border border-black/60 px-3 py-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wide">{translatePrintText(metric.label, isDari)}</div>
                  <div className="mt-1 text-[15px] font-bold">{metric.value}</div>
                  {metric.hint ? <div className="mt-1 text-[10px]">{translatePrintText(metric.hint, isDari)}</div> : null}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div>
          <div className="mb-3">
            <h2 className="text-[17px] font-bold">{translatePrintText(bundle.table.title, isDari)}</h2>
            {bundle.table.subtitle ? <p className="text-[12px]">{translatePrintText(bundle.table.subtitle, isDari)}</p> : null}
          </div>
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr>
                {bundle.table.columns.map((column) => (
                  <th key={column.key} className="border border-black px-2 py-2 text-left font-bold">
                    {translatePrintText(column.label, isDari)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bundle.table.rows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, bundle.table.columns.length)} className="border border-black px-3 py-6 text-center">
                    {translatePrintText(bundle.emptyMessage, isDari)}
                  </td>
                </tr>
              ) : (
                bundle.table.rows.map((row) => (
                  <tr key={row.id}>
                    {bundle.table.columns.map((column) => (
                      <td key={`${row.id}-${column.key}`} className="border border-black px-2 py-2 align-top">
                        {formatPrintCellValue(row, column, isDari)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {(bundle.sections ?? []).map((section) => (
          <div key={section.key}>
            <div className="mb-3">
              <h2 className="text-[17px] font-bold">{translatePrintText(section.title, isDari)}</h2>
              {section.subtitle ? <p className="text-[12px]">{translatePrintText(section.subtitle, isDari)}</p> : null}
            </div>
            <table className="w-full border-collapse text-[11px]">
              <thead>
                <tr>
                  {section.columns.map((column) => (
                    <th key={column.key} className="border border-black px-2 py-2 text-left font-bold">
                      {translatePrintText(column.label, isDari)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section.rows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(1, section.columns.length)} className="border border-black px-3 py-6 text-center">
                      {t("noSectionRows", "No section rows are available for the selected period.")}
                  </td>
                </tr>
                ) : (
                  section.rows.map((row) => (
                    <tr key={row.id}>
                      {section.columns.map((column) => (
                        <td key={`${row.id}-${column.key}`} className="border border-black px-2 py-2 align-top">
                          {formatPrintCellValue(row, column, isDari)}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ))}

        <div className="flex justify-evenly pt-10 text-[12px] font-semibold">
            <div className="min-w-[48mm] text-center">
              <div className="border-b border-black pb-6" />
            <div className="mt-3">{t("preparedBy", "Prepared By")}</div>
          </div>
          <div className="min-w-[48mm] text-center">
            <div className="border-b border-black pb-6" />
            <div className="mt-3">{t("reviewedBy", "Reviewed By")}</div>
          </div>
          <div className="min-w-[48mm] text-center">
            <div className="border-b border-black pb-6" />
            <div className="mt-3">{t("authorizedSignature", "Authorized Signature")}</div>
          </div>
        </div>
      </div>
    </LetterheadPrintShell>
  );
}
