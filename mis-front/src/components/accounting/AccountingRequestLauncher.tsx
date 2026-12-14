"use client";

import { useState } from "react";
import { useSelector } from "react-redux";
import { useLanguage } from "../../../app/context/LanguageContext";
import { Modal } from "@/components/ui/modal";
import { AccountingOperationForm } from "./AccountingOperationForm";
import { today } from "./AccountingForm";
import { accountingError, cachedAccounting, loadAccounting, saveAccountingDraft, type AccountingRow, type AccountingWorkspace } from "@/modules/accounting/accounting.repo";
import { notifySuccess } from "@/lib/notify";
import type { RootState } from "@/store/store";

export function AccountingRequestLauncher({ kind, source, sourceLabel }: {
  kind: string; source: Record<string, string | number>; sourceLabel: string;
}) {
  const { t, tr } = useLanguage();
  const user = useSelector((state: RootState) => state.auth.user);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [workspace, setWorkspace] = useState<AccountingWorkspace | null>(null);
  const [record, setRecord] = useState<AccountingRow | null>(null);
  const [error, setError] = useState("");
  const allowed = user?.roles?.includes("Admin") || user?.permissions.includes("accounting.manage");
  if (!allowed || Object.entries(source).some(([key, value]) => key.endsWith("_id") && Number(value) <= 0)) return null;

  async function start() {
    setOpen(true); setBusy(true); setError(""); setWorkspace(null);
    setRecord({ uuid: crypto.randomUUID(), kind, payload: source });
    try {
      const filters = { from: `${today().slice(0, 7)}-01`, to: today(), project_id: "" };
      const context = navigator.onLine ? await loadAccounting(filters) : await cachedAccounting(filters);
      if (!context) throw new Error(t("accounting.noCache"));
      setWorkspace(context);
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }

  async function submit(payload: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const result = await saveAccountingDraft("operations", payload);
      if (result.error) { setError(result.error); return; }
      setOpen(false);
      notifySuccess(t(result.queued ? "accounting.queued" : "accounting.sourceRequestSaved"));
    } catch (reason) { setError(accountingError(reason)); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" onClick={() => { void start(); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">{t(`accounting.${kind}`)}</button>
    <Modal isOpen={open} onClose={() => { if (!busy) setOpen(false); }} title={`${t(`accounting.${kind}`)} - ${sourceLabel}`} size="xl">
      {error && <p role="alert" className="mb-3 text-sm text-red-600">{tr(error)}</p>}
      {!workspace && busy && <p>{tr("Loading...")}</p>}
      {workspace && record && <AccountingOperationForm workspace={workspace} record={record} busy={busy} onSave={submit} lockedKind lockedFields={Object.keys(source).filter(key => key.endsWith("_id"))} />}
    </Modal>
  </>;
}
