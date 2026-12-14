"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSelector } from "react-redux";
import { AccountingForm, today, type AccountingFormKind } from "@/components/accounting/AccountingForm";
import { Badge } from "@/components/ui/Badge";
import type { PurchaseRequestRow } from "@/db/localDB";
import { useLanguage } from "../../../app/context/LanguageContext";
import { accountingAction, accountingError, cachedAccounting, loadAccounting, saveAccountingDraft, type AccountingRow, type AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import type { RootState } from "@/store/store";

type Editor = { kind: Extract<AccountingFormKind, "orders" | "invoices" | "payment">; target?: string };

const card = "rounded-xl border border-slate-200 bg-white p-4 dark:border-[#2a2a3e] dark:bg-[#12121a]";
const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-[#1a1a2e]";

function dateOnly(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return `${today().slice(0, 7)}-01`;
  return new Date(value).toISOString().slice(0, 10);
}

export function PurchaseRequestWorkflow({
  request,
  onReceive,
  onChanged,
}: {
  request: PurchaseRequestRow;
  onReceive: (request: PurchaseRequestRow) => void;
  onChanged: () => void;
}) {
  const { t, tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const [workspace, setWorkspace] = useState<AccountingWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const label = (key: string) => t(`financeSimple.${key}`, key);
  const can = (permission: string) => Boolean(user?.roles?.includes("Admin") || user?.permissions.includes(permission));
  const canReceive = Boolean(
    user?.roles?.some(role => ["Admin", "Storekeeper", "Accountant"].includes(role)) ||
    user?.permissions.some(permission => ["inventory.issue", "purchase_requests.receive", "purchase_requests.finance"].includes(permission))
  );

  const filter = useMemo(() => ({ from: dateOnly(request.requested_at), to: today(), project_id: "" }), [request.requested_at]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void (async () => {
      const cached = await cachedAccounting(filter);
      if (active && cached) setWorkspace(cached);
      if (navigator.onLine) {
        const fresh = await loadAccounting(filter);
        if (active) setWorkspace(fresh);
      }
    })()
      .then(() => { if (active) setError(""); })
      .catch(reason => { if (active) setError(accountingError(reason)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter]);

  const requestId = Number(request.id || 0);
  const order = workspace?.orders
    ?.filter(row => Number(row.purchase_request_id) === requestId)
    .sort((left, right) => Number(right.id || 0) - Number(left.id || 0))[0];
  const invoice = order
    ? workspace?.invoices?.filter(row => Number(row.purchase_order_id) === Number(order.id)).sort((left, right) => Number(right.id || 0) - Number(left.id || 0))[0]
    : undefined;
  const paid = Number(invoice?.paid_usd || 0);
  const remaining = Math.max(0, Number(invoice?.amount_usd || 0) - paid);
  const hasReceipt = Boolean(request.received_at) || ["partial_received", "completed", "received"].includes(String(request.status).toLowerCase()) ||
    Boolean(request.items?.some(item => Number(item.quantity_received || 0) > 0));
  const needsMoreReceipt = !["completed", "received"].includes(String(request.status).toLowerCase()) &&
    Boolean(request.items?.some(item => Number(item.quantity_received || 0) < Number(item.quantity_approved ?? item.quantity_requested ?? 0)));
  const received = hasReceipt;
  const requestApproved = String(request.status).toLowerCase() === "approved" || Boolean(request.payment_account_transaction_id) || received;

  async function reload() {
    const data = navigator.onLine ? await loadAccounting(filter) : await cachedAccounting(filter);
    if (!data) throw new Error(label("workflowNoCache"));
    setWorkspace(data);
    onChanged();
  }

  async function save(payload: Record<string, unknown>) {
    if (!editor) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (editor.kind === "payment") {
        await accountingAction(`invoices/${editor.target}/pay`, payload);
      } else {
        const result = await saveAccountingDraft(editor.kind, payload);
        if (result.error) throw new Error(result.error);
        if (result.queued) setMessage(label("workflowQueued"));
      }
      setEditor(null);
      await reload();
    } catch (reason) {
      setError(accountingError(reason));
    } finally {
      setBusy(false);
    }
  }

  async function runAction(path: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await accountingAction(path);
      setMessage(label("workflowSaved"));
      await reload();
    } catch (reason) {
      setError(accountingError(reason));
    } finally {
      setBusy(false);
    }
  }

  const statusBadge = (value: unknown) => <Badge color={String(value) === "approved" || String(value) === "paid" ? "emerald" : "amber"}>{tr(String(value || "pending"))}</Badge>;
  const step = (number: number, title: string, detail: string, state: "done" | "current" | "waiting", action?: ReactNode) => (
    <section key={number} className={`${card} ${state === "current" ? "border-blue-300 ring-1 ring-blue-200 dark:border-blue-500/50 dark:ring-blue-500/20" : ""}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold ${state === "done" ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" : state === "current" ? "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300" : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"}`}>{state === "done" ? "✓" : number}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-900 dark:text-white">{title}</h3>{action}</div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{detail}</p>
        </div>
      </div>
    </section>
  );

  if (loading && !workspace) return <p className="p-4 text-sm text-slate-500">{label("workflowLoading")}</p>;
  if (editor && workspace) {
    return <div className="space-y-4">
      <button type="button" className={button} disabled={busy} onClick={() => setEditor(null)}>{label("workflowBack")}</button>
      <AccountingForm
        key={`${editor.kind}-${editor.target || request.uuid}`}
        kind={editor.kind}
        workspace={workspace}
        record={editor.kind === "payment" ? { amount_usd: remaining } as AccountingRow : undefined}
        fixedPurchaseRequestId={editor.kind === "orders" ? requestId : undefined}
        purchaseRequestItems={editor.kind === "orders" ? request.items?.filter(item => Number(item.quantity_approved) > 0).map(item => ({
          id: Number(item.id), name: item.asset_name || item.material_name || item.asset_type || label("requestedItem"),
          unit: item.unit, quantity: Number(item.quantity_approved), unitPrice: item.estimated_unit_price,
        })) : undefined}
        fixedPurchaseOrderId={editor.kind === "invoices" ? Number(order?.id) : undefined}
        onSave={save}
        busy={busy}
      />
    </div>;
  }

  return <div className="space-y-3">
    <p className="text-sm text-slate-600 dark:text-slate-300">{label("workflowIntro")}</p>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-200">{tr(error)}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-200">{message}</p>}
    {step(1, label("workflowRequest"), `${request.request_no} · ${request.vendor_name || label("workflowSupplierMissing")}`, requestApproved ? "done" : "current", statusBadge(request.status))}
    {step(2, label("workflowOrder"), order ? `${String(order.number || "")} · ${String(order.status || "")}` : label(requestApproved ? "workflowOrderMissing" : "workflowOrderAfterApproval"), order?.status === "approved" ? "done" : requestApproved ? "current" : "waiting", !order && requestApproved && can("purchase_orders.create") ? <button type="button" className={button} disabled={busy} onClick={() => setEditor({ kind: "orders" })}>{label("workflowCreateOrder")}</button> : order?.status === "draft" ? Number(order.created_by) !== Number(user?.id) && can("purchase_orders.approve") ? <button type="button" className={button} disabled={busy} onClick={() => { void runAction(`orders/${order.uuid}/approve`); }}>{label("workflowApproveOrder")}</button> : <span className="text-xs text-amber-700 dark:text-amber-300">{label("workflowOtherApprover")}</span> : undefined)}
    {step(3, label("workflowReceipt"), received && !needsMoreReceipt ? `${request.purchase_receipt_no || label("workflowReceived")}` : received ? label("workflowReceiveMore") : label(order?.status === "approved" ? "workflowReceiveNext" : "workflowReceiptAfterOrder"), received && !needsMoreReceipt ? "done" : order?.status === "approved" && needsMoreReceipt ? "current" : "waiting", order?.status === "approved" && needsMoreReceipt && canReceive ? <button type="button" className={button} disabled={busy} onClick={() => onReceive(request)}>{label(received ? "workflowReceiveMoreButton" : "workflowReceive")}</button> : undefined)}
    {step(4, label("workflowInvoice"), invoice ? `${String(invoice.invoice_number || "")} · ${String(invoice.status || "")}` : label(received ? "workflowInvoiceMissing" : "workflowInvoiceAfterReceipt"), invoice?.status === "approved" || invoice?.status === "paid" || invoice?.status === "partial" ? "done" : received ? "current" : "waiting", !invoice && received && order?.status === "approved" && can("supplier_invoices.manage") ? <button type="button" className={button} disabled={busy} onClick={() => setEditor({ kind: "invoices" })}>{label("workflowCreateInvoice")}</button> : invoice?.status === "draft" ? Number(invoice.created_by) !== Number(user?.id) && can("supplier_invoices.approve") ? <button type="button" className={button} disabled={busy} onClick={() => { void runAction(`invoices/${invoice.uuid}/approve`); }}>{label("workflowApproveInvoice")}</button> : <span className="text-xs text-amber-700 dark:text-amber-300">{label("workflowOtherApprover")}</span> : undefined)}
    {step(5, label("workflowPayment"), invoice?.status === "paid" || (invoice && remaining <= 0) ? label("workflowPaid") : invoice ? `${label("workflowBalance")}: ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(remaining)}` : label("workflowPaymentAfterInvoice"), invoice && remaining <= 0 ? "done" : invoice?.status === "approved" || invoice?.status === "partial" ? "current" : "waiting", invoice && remaining > 0 && ["approved", "partial"].includes(String(invoice.status)) && can("supplier_invoices.pay") ? <button type="button" className={button} disabled={busy} onClick={() => setEditor({ kind: "payment", target: String(invoice.uuid) })}>{label("workflowPay")}</button> : undefined)}
    {loading && <p className="text-xs text-slate-500">{label("workflowRefreshing")}</p>}
  </div>;
}
