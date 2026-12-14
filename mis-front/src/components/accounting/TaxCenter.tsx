"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { FormField } from "@/components/ui/FormField";
import { api } from "@/lib/api";
import { accountingError, type AccountingRow } from "@/modules/accounting/accounting.repo";
import { useLanguage } from "../../../app/context/LanguageContext";

type TaxSummary = {
  settings: { version?: number; is_active?: boolean; effective_from?: string | null; display_usd_to_afn_rate?: number | null; rules: Record<string, unknown> };
  profit_tax_preview: ProfitTaxPreview;
  summary: Record<string, number>;
  totals: Record<string, { assessed_usd: number; remitted_usd: number; outstanding_usd: number; withheld_credit_usd: number }>;
  assessments: AccountingRow[];
  remittances: AccountingRow[];
};

type ProfitTaxPreview =
  | { status: "rules_inactive" | "exchange_rate_missing" }
  | { status: "ready"; fiscal_year: number; from: string; to: string; usd_to_afn_rate: number; rate_percent: number; income_usd: number; expenses_usd: number; sales_usd: number; profit_before_usd: number; opening_loss_usd: number; loss_used_usd: number; estimated_tax_usd: number; prior_loss_known: boolean };

type MissingBrtSale = {
  sale_id: number;
  reference: string;
  handover_date: string | null;
  project: string;
  apartment: string;
  taxable_base_usd: number;
  rate_percent: number;
  estimated_tax_usd: number;
  status: "ready" | "tax_rules_inactive" | "exchange_rate_missing";
  can_assess: boolean;
};

type RuleField = { path: string; label: string; min?: number; max?: number; step?: number };
const rulesGroups: { title: string; fields: RuleField[] }[] = [
  { title: "BRT", fields: [{ path: "brt.rate_percent", label: "BRT rate (%)", max: 100, step: 0.01 }] },
  { title: "Purchase withholding", fields: [
    { path: "purchase_withholding.annual_threshold_afn", label: "Annual supplier threshold (USD)", min: 0, step: 0.01 },
    { path: "purchase_withholding.licensed_rate_percent", label: "Licensed supplier rate (%)", max: 100, step: 0.01 },
    { path: "purchase_withholding.unlicensed_rate_percent", label: "Unlicensed supplier rate (%)", max: 100, step: 0.01 },
  ] },
  { title: "Rental withholding", fields: [
    { path: "rental_withholding.exempt_through_afn", label: "Rental exemption through (USD)", min: 0, step: 0.01 },
    { path: "rental_withholding.middle_from_afn", label: "10% rental band starts at (USD)", min: 0, step: 0.01 },
    { path: "rental_withholding.middle_limit_afn", label: "Middle band limit (USD)", min: 0, step: 0.01 },
    { path: "rental_withholding.middle_rate_percent", label: "Middle band rate (%)", max: 100, step: 0.01 },
    { path: "rental_withholding.upper_fixed_afn", label: "Upper band fixed amount (USD)", min: 0, step: 0.01 },
    { path: "rental_withholding.upper_threshold_afn", label: "Upper band starts at (USD)", min: 0, step: 0.01 },
    { path: "rental_withholding.upper_rate_percent", label: "Upper band marginal rate (%)", max: 100, step: 0.01 },
  ] },
  { title: "Salary withholding", fields: [
    { path: "salary_withholding.exempt_through_afn", label: "Exempt through (USD)", min: 0, step: 0.01 },
    { path: "salary_withholding.second_limit_afn", label: "Second band limit (USD)", min: 0, step: 0.01 },
    { path: "salary_withholding.second_rate_percent", label: "Second band rate (%)", max: 100, step: 0.01 },
    { path: "salary_withholding.third_limit_afn", label: "Third band limit (USD)", min: 0, step: 0.01 },
    { path: "salary_withholding.third_fixed_afn", label: "Third band fixed amount (USD)", min: 0, step: 0.01 },
    { path: "salary_withholding.third_rate_percent", label: "Third band rate (%)", max: 100, step: 0.01 },
    { path: "salary_withholding.top_fixed_afn", label: "Top band fixed amount (USD)", min: 0, step: 0.01 },
    { path: "salary_withholding.top_rate_percent", label: "Top band rate (%)", max: 100, step: 0.01 },
  ] },
  { title: "Profit tax", fields: [
    { path: "profit_tax.rate_percent", label: "Profit tax rate (%)", max: 100, step: 0.01 },
    { path: "fiscal_calendar.start_month", label: "Fiscal year start month (1-12)", min: 1, max: 12, step: 1 },
    { path: "fiscal_calendar.start_day", label: "Fiscal year start day (1-31)", min: 1, max: 31, step: 1 },
  ] },
];

function nestedValue(source: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => current && typeof current === "object" ? (current as Record<string, unknown>)[key] : undefined, source);
}

function copyRules(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function formatAmount(value: unknown, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 2 }).format(Number(value || 0));
}

export function TaxCenter({
  from,
  to,
  projectId,
  accounts,
  online,
  canManage,
  canPost,
  onChanged,
}: {
  from: string;
  to: string;
  projectId?: string;
  accounts: AccountingRow[];
  online: boolean;
  canManage: boolean;
  canPost: boolean;
  onChanged: () => void;
}) {
  const { t, isDari, dir, tr } = useLanguage();
  const label = (key: string) => t(`accounting.${key}`, key);
  const locale = isDari ? "fa-AF" : "en-US";
  const [data, setData] = useState<TaxSummary | null>(null);
  const [rules, setRules] = useState<Record<string, unknown>>({});
  const [usdToAfnRate, setUsdToAfnRate] = useState<number | null>(null);
  const [missingBrt, setMissingBrt] = useState<MissingBrtSale[]>([]);
  const [active, setActive] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [activationConfirmation, setActivationConfirmation] = useState("");
  const [profitYear, setProfitYear] = useState(String(new Date().getFullYear() - 1));
  const [openingLoss, setOpeningLoss] = useState("0");
  const [profitConfirmation, setProfitConfirmation] = useState("");
  const [remittance, setRemittance] = useState({ tax_type: "brt", fiscal_year: String(new Date().getFullYear()), account_id: "", amount_usd: "", payment_date: new Date().toISOString().slice(0, 10), document_reference: "" });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<ProfitTaxPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  async function previewProfitTax() {
    setPreviewLoading(true);
    setPreviewError("");
    try {
      const response = await api.get<{ data: TaxSummary }>("/api/accounting/taxes", { params: { from, to, project_id: projectId || undefined } });
      if (!response.data.data.profit_tax_preview) throw new Error(label("profitPreviewUnavailable"));
      setPreview(response.data.data.profit_tax_preview);
    } catch (reason) {
      setPreview(null);
      setPreviewError(accountingError(reason));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function refresh() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<{ data: TaxSummary }>("/api/accounting/taxes", { params: { from, to, project_id: projectId || undefined } });
      const next = response.data.data;
      setData(next);
      setRules(copyRules(next.settings.rules));
      setActive(Boolean(next.settings.is_active));
      setUsdToAfnRate(Number(next.settings.display_usd_to_afn_rate) > 1 ? Number(next.settings.display_usd_to_afn_rate) : null);
      if (next.settings.effective_from) setEffectiveFrom(String(next.settings.effective_from).slice(0, 10));
      if (canManage) {
        try {
          const pending = await api.get<{ data: MissingBrtSale[] }>("/api/accounting/taxes/missing-brt", { params: { from, to, project_id: projectId || undefined } });
          setMissingBrt(pending.data.data);
        } catch { setMissingBrt([]); }
      } else setMissingBrt([]);
    } catch (reason) {
      setError(accountingError(reason));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (online) void refresh();
    else { setData(null); setError(label("taxRequiresOnline")); }
    // The filter values define the server report snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, projectId, online, canManage]);

  useEffect(() => {
    if (!online || !effectiveFrom) return;
    let cancelled = false;
    api.get<{ data: { rate: number } }>("/api/accounting/taxes/exchange-rate", { params: { date: effectiveFrom } })
      .then(response => { if (!cancelled) setUsdToAfnRate(Number(response.data.data.rate) || null); })
      .catch(reason => { if (!cancelled) { setUsdToAfnRate(null); setError(accountingError(reason)); } });
    return () => { cancelled = true; };
  }, [effectiveFrom, online]);

  function updateRule(path: string, value: number) {
    setRules(previous => {
      const next = copyRules(previous);
      const keys = path.split(".");
      let target = next;
      for (const key of keys.slice(0, -1)) {
        const child = target[key];
        if (!child || typeof child !== "object") target[key] = {};
        target = target[key] as Record<string, unknown>;
      }
      target[keys[keys.length - 1]] = path.endsWith("_afn") && usdToAfnRate
        ? Math.round(value * usdToAfnRate * 100) / 100
        : value;
      return next;
    });
  }

  function ruleInputValue(path: string): number {
    const value = Number(nestedValue(rules, path) ?? 0);
    if (!path.endsWith("_afn")) return value;
    return usdToAfnRate ? Math.round(value / usdToAfnRate * 100) / 100 : 0;
  }

  async function saveRules(event: FormEvent) {
    event.preventDefault();
    if (!online || !canManage || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api.put("/api/accounting/taxes/settings", { rules, effective_from: effectiveFrom, is_active: active, activation_confirmation: activationConfirmation });
      setMessage(label("taxRulesSaved"));
      setActivationConfirmation("");
      await refresh();
      onChanged();
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }

  async function finalizeProfitTax(event: FormEvent) {
    event.preventDefault();
    if (!online || !canManage || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api.post("/api/accounting/taxes/profit-assessment", { fiscal_year: Number(profitYear), opening_loss_carryforward_usd: Number(openingLoss), confirmation: profitConfirmation });
      setProfitConfirmation("");
      setMessage(label("profitTaxFinalized"));
      await refresh();
      onChanged();
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }

  async function postRemittance(event: FormEvent) {
    event.preventDefault();
    if (!online || !canPost || busy) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api.post("/api/accounting/taxes/remittances", { ...remittance, uuid: crypto.randomUUID(), account_id: Number(remittance.account_id), amount_usd: Number(remittance.amount_usd) });
      setRemittance(previous => ({
        ...previous, amount_usd: "", document_reference: "",
        tax_type: previous.tax_type === "rental_company_tax" ? "" : previous.tax_type,
      }));
      setMessage(label("taxRemittancePosted"));
      await refresh();
      onChanged();
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }

  async function assessMissedBrt(sale: MissingBrtSale) {
    if (!online || !canManage || busy || !sale.can_assess) return;
    const prompt = `${label("confirmMissingBrt")}\n${sale.reference}: ${formatAmount(sale.taxable_base_usd, "USD", locale)} × ${sale.rate_percent}% = ${formatAmount(sale.estimated_tax_usd, "USD", locale)}`;
    if (!window.confirm(prompt)) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await api.post("/api/accounting/taxes/missing-brt", { sale_id: sale.sale_id, confirmation: "ASSESS MISSED BRT" });
      setMessage(label("missingBrtPosted"));
      await refresh();
      onChanged();
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }

  const card = "rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-[#12121a]";
  const activeAccounts = accounts.filter(account => account.status !== "inactive");
  const hasTenantCredit = (data?.summary.rental_tax_credit_usd ?? 0) > 0;

  return <div className="space-y-5" dir={dir}>
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
      <p className="font-semibold">{label("taxBasisCautionTitle")}</p>
      <p className="mt-1">{label("taxBasisCaution")}</p>
      <p className="mt-1">{active ? `${label("taxRulesActiveFrom")} ${data?.settings.effective_from || effectiveFrom}` : label("taxRulesInactive")}</p>
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-200">{isDari ? tr(error) : error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">{message}</p>}
    {loading && <p className="text-sm text-slate-500">{label("taxLoading")}</p>}
    {data && <>
      <p className="text-xs text-slate-500">{label("taxAmountsShownUsd")}</p>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          ["taxAssessed", formatAmount(data.summary.assessed_usd, "USD", locale)],
          ["taxRemitted", formatAmount(data.summary.remitted_usd, "USD", locale)],
          ["taxPayable", formatAmount(data.summary.tax_payable_usd, "USD", locale)],
          ...(hasTenantCredit ? [["rentalTaxCredit", formatAmount(data.summary.rental_tax_credit_usd, "USD", locale)]] : []),
          ["profitBeforeTax", formatAmount(data.summary.profit_before_profit_tax_usd, "USD", locale)],
          ["profitTaxAssessed", formatAmount(data.summary.profit_tax_assessed_usd, "USD", locale)],
          ["profitAfterTax", formatAmount(data.summary.profit_after_tax_usd, "USD", locale)],
        ].map(([key, value]) => <div key={key} className={card}><p className="text-xs text-slate-500">{label(key)}</p><p className="mt-2 text-xl font-semibold">{value}</p></div>)}
      </section>
      <details className={card}>
        <summary className="cursor-pointer font-semibold">{label("profitPreviewTitle")}</summary>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
          <p className="text-sm text-slate-500">{label("profitPreviewHelp")}</p>
          <button type="button" onClick={() => void previewProfitTax()} disabled={!online || previewLoading} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{label(previewLoading ? "profitPreviewLoading" : "profitPreviewButton")}</button>
        </div>
        {previewError && <p role="alert" className="mt-3 text-sm text-red-600">{previewError}</p>}
        {preview && preview.status !== "ready" && <p role="alert" className="mt-3 text-sm text-amber-600">{label(preview.status === "rules_inactive" ? "profitPreviewRulesInactive" : "profitPreviewRateMissing")}</p>}
        {preview && preview.status === "ready" && <div className="mt-4 space-y-3">
          <p className="text-sm text-slate-500">{label("fiscalYear")} {preview.fiscal_year}: {preview.from} - {preview.to} · 1 USD = {preview.usd_to_afn_rate} AFN</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[
            ["profitPreviewIncome", preview.income_usd], ["profitPreviewExpenses", preview.expenses_usd],
            ["profitBeforeTax", preview.profit_before_usd], ["profitPreviewSales", preview.sales_usd],
            ["profitPreviewOpeningLoss", preview.opening_loss_usd], ["profitPreviewLossUsed", preview.loss_used_usd],
            ["profitPreviewEstimate", preview.estimated_tax_usd],
            ["profitPreviewAfterTax", Number(preview.profit_before_usd) - Number(preview.estimated_tax_usd)],
          ].map(([key, value]) => <div key={String(key)} className="rounded-lg bg-slate-100 p-3 dark:bg-slate-900"><p className="text-xs text-slate-500">{label(String(key))}</p><p className="mt-1 font-semibold">{formatAmount(value, "USD", locale)}{key === "profitPreviewEstimate" ? ` (${preview.rate_percent}%)` : ""}</p></div>)}</div>
          {!preview.prior_loss_known && <p className="text-sm text-amber-600">{label("profitPreviewLossUnknown")}</p>}
          <p className="text-sm text-slate-500">{label("profitPreviewCaution")}</p>
        </div>}
      </details>
      {canManage && missingBrt.length > 0 && <section className={card}>
        <h3 className="font-semibold">{label("missedBrtTitle")}</h3>
        <p className="mt-1 text-sm text-slate-500">{label("missedBrtHelp")}</p>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">{missingBrt.map(sale => <article key={sale.sale_id} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{sale.reference}</p><p className="text-xs text-slate-500">{sale.project}{sale.apartment ? ` · ${sale.apartment}` : ""} · {sale.handover_date || ""}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{label(`missingBrt_${sale.status}`)}</span></div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm"><p>{label("taxableBase")}: {formatAmount(sale.taxable_base_usd, "USD", locale)}</p><p>{label("taxRate")}: {sale.rate_percent}%</p><p className="col-span-2 font-semibold">{label("estimatedTax")}: {formatAmount(sale.estimated_tax_usd, "USD", locale)}</p></div>
          {sale.can_assess && <button type="button" onClick={() => void assessMissedBrt(sale)} disabled={busy} className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{label("assessMissedBrt")}</button>}
        </article>)}</div>
      </section>}
      <section className={card}>
        <h3 className="mb-3 font-semibold">{label("taxAssessments")}</h3>
        {data.assessments.length === 0 ? <p className="text-sm text-slate-500">{label("noTaxAssessments")}</p> : <div className="grid gap-3 lg:grid-cols-2">{data.assessments.map(row => <article key={String(row.uuid)} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-medium">{label(`taxType_${String(row.tax_type)}`)}</p><p className="text-xs text-slate-500">{String(row.reference || row.source_uuid)} · {String(row.tax_date)}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs dark:bg-slate-800">{label(String(row.status))}</span></div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm"><p>{label("taxableBase")}: {formatAmount(row.taxable_base_usd, "USD", locale)}</p><p>{label("taxRate")}: {Number(row.rate_percent || 0)}%</p><p className="col-span-2 font-semibold">{label("taxAmount")}: {formatAmount(row.tax_amount_usd, "USD", locale)}</p></div>
        </article>)}</div>}
      </section>
      <section className={card}>
        <h3 className="mb-3 font-semibold">{label("taxRemittanceHistory")}</h3>
        {data.remittances.length === 0 ? <p className="text-sm text-slate-500">{label("noTaxRemittances")}</p> : <div className="grid gap-3 lg:grid-cols-2">{data.remittances.map(row => <article key={String(row.uuid)} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <p className="font-medium">{label(`taxType_${String(row.tax_type)}`)} · {String(row.fiscal_year)}</p>
          <p className="mt-1 text-xs text-slate-500">{String(row.payment_date)} · {String(row.document_reference)}</p>
          <p className="mt-2 font-semibold">{formatAmount(row.amount_usd, "USD", locale)}</p>
        </article>)}</div>}
      </section>
      {canManage && <section className={card}>
        <h3 className="font-semibold">{label("profitTaxFinalize")}</h3>
        <p className="mt-1 text-sm text-slate-500">{label("profitTaxFinalizeHelp")}</p>
        <form className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={event => void finalizeProfitTax(event)}>
          <FormField type="number" label={label("fiscalYear")} value={profitYear} onChange={value => setProfitYear(String(value))} required />
          <FormField type="number" label={label("openingLossCarryforward")} value={openingLoss} onChange={value => setOpeningLoss(String(value))} />
          <FormField label={label("profitTaxConfirmation")} value={profitConfirmation} onChange={value => setProfitConfirmation(String(value))} placeholder="ASSESS PROFIT TAX" required />
          <button className="self-end rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50" disabled={!online || busy || profitConfirmation !== "ASSESS PROFIT TAX"}>{label("finalizeProfitTax")}</button>
        </form>
      </section>}
      {canPost && <section className={card}>
        <h3 className="font-semibold">{label("taxRemittance")}</h3>
        <p className="mt-1 text-sm text-slate-500">{label("taxRemittanceHelp")}</p>
        <form className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" onSubmit={event => void postRemittance(event)}>
          <FormField type="select" required label={label("taxType")} value={remittance.tax_type} onChange={value => setRemittance(old => ({ ...old, tax_type: String(value) }))} options={[
            { value: "brt", label: label("taxType_brt") }, { value: "purchase_withholding", label: label("taxType_purchase_withholding") },
            ...(data.totals.rental_company_tax?.outstanding_usd > 0
              ? [{ value: "rental_company_tax", label: label("taxType_rental_company_tax") }] : []),
            { value: "salary_withholding", label: label("taxType_salary_withholding") }, { value: "profit_tax", label: label("taxType_profit_tax") },
          ]} />
          <FormField type="number" label={label("fiscalYear")} value={remittance.fiscal_year} onChange={value => setRemittance(old => ({ ...old, fiscal_year: String(value) }))} required />
          <FormField type="select" label={label("taxPaymentAccount")} value={remittance.account_id} onChange={value => setRemittance(old => ({ ...old, account_id: String(value) }))} options={activeAccounts.map(account => ({ value: Number(account.id), label: `${String(account.name)} (${String(account.currency || "USD")})` }))} required />
          <FormField type="number" label={label("remittanceAmountUsd")} value={remittance.amount_usd} onChange={value => setRemittance(old => ({ ...old, amount_usd: String(value) }))} required />
          <FormField type="date" label={label("taxPaymentDate")} value={remittance.payment_date} onChange={value => setRemittance(old => ({ ...old, payment_date: String(value) }))} required />
          <FormField label={label("taxPaymentReference")} value={remittance.document_reference} onChange={value => setRemittance(old => ({ ...old, document_reference: String(value) }))} required />
          <button className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50 sm:col-span-2 xl:col-span-3" disabled={!online || busy || !remittance.tax_type || !remittance.account_id || Number(remittance.amount_usd) <= 0 || !remittance.document_reference.trim()}>{label("postTaxRemittance")}</button>
        </form>
      </section>}
      {canManage && <details className={card}>
        <summary className="cursor-pointer font-semibold">{label("taxRules")}</summary>
        <form className="mt-4 space-y-5" onSubmit={event => void saveRules(event)}>
          <div className="flex flex-wrap items-center gap-4">
            <FormField type="date" label={label("effectiveFrom")} value={effectiveFrom} onChange={value => setEffectiveFrom(String(value))} required />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)} />{label("activateTaxRules")}</label>
            {active && <FormField label={label("activationConfirmation")} value={activationConfirmation} onChange={value => setActivationConfirmation(String(value))} placeholder="CONFIRM TAX RULES" required />}
          </div>
          {!usdToAfnRate && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{label("taxExchangeRateRequired")}</p>}
          {rulesGroups.map(group => <fieldset key={group.title} className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-700"><legend className="max-w-full px-2 text-sm font-semibold [overflow-wrap:anywhere]">{label(`taxGroup_${group.title}`)}</legend><div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">{group.fields.map(field => <div key={field.path} className="min-w-0"><FormField type="number" label={label(`taxRule_${field.path}`)} value={ruleInputValue(field.path)} onChange={value => updateRule(field.path, Number(value))} disabled={field.path.endsWith("_afn") && !usdToAfnRate} required /></div>)}</div></fieldset>)}
          <p className="text-xs text-slate-500">{label("rentalBandAssumption")}</p>
          <button className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50" disabled={!online || busy || !usdToAfnRate || (active && activationConfirmation !== "CONFIRM TAX RULES")}>{label("saveTaxRules")}</button>
        </form>
      </details>}
      <section className={card}>
        <h3 className="font-semibold">{label("taxByType")}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {Object.entries(data.totals).filter(([type, totals]) => {
            if (type === "rental_withholding") return hasTenantCredit;
            return type !== "rental_company_tax" || totals.assessed_usd > 0 || totals.remitted_usd > 0 || totals.outstanding_usd > 0;
          }).map(([type, totals]) => <div key={type} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-900">
            <p className="font-medium">{label(`taxType_${type}`)}</p>
            <p className="mt-2 text-xs text-slate-500">{label("taxAssessed")}: {formatAmount(totals.assessed_usd, "USD", locale)}</p>
            <p className="text-xs text-slate-500">{label("taxRemitted")}: {formatAmount(totals.remitted_usd, "USD", locale)}</p>
            <p className="text-xs text-slate-500">{label(type === "rental_withholding" ? "rentalTaxCredit" : "taxPayable")}: {formatAmount(type === "rental_withholding" ? totals.withheld_credit_usd : totals.outstanding_usd, "USD", locale)}</p>
          </div>)}
        </div>
      </section>
    </>}
  </div>;
}
