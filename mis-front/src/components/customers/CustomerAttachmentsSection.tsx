"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { DocumentsTable } from "@/components/documents/DocumentsTable";
import { DocumentPreviewModal } from "@/components/documents/DocumentPreviewModal";
import { subscribeAppEvent } from "@/lib/appEvents";
import { notifyError, notifySuccess } from "@/lib/notify";
import { useLanguage } from "../../../app/context/LanguageContext";
import { customersPullToLocal } from "@/modules/customers/customers.repo";
import {
  documentDelete,
  documentsListByReferenceLocal,
  type SystemDocumentRow,
} from "@/modules/documents/documents.repo";

type Props = {
  customerId?: number | null;
  customerUuid?: string | null;
  title?: string;
  description?: string;
  onDocumentsChanged?: () => Promise<void> | void;
};

export function CustomerAttachmentsSection({
  customerId,
  customerUuid,
  title = "Customer Attachments",
  description = "Preview, download, and remove the files already linked to this customer.",
  onDocumentsChanged,
}: Props) {
  const { tr } = useLanguage();
  const referenceId = Number(customerId ?? 0);
  const referenceUuid = String(customerUuid ?? "").trim();
  const hasIdentity = referenceId > 0 || referenceUuid !== "";

  const [rows, setRows] = useState<SystemDocumentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [previewRow, setPreviewRow] = useState<SystemDocumentRow | null>(null);

  const loadRows = useCallback(
    async (withCustomerPull: boolean) => {
      if (!hasIdentity) {
        setRows([]);
        return;
      }

      setLoading(true);
      try {
        if (withCustomerPull && typeof navigator !== "undefined" && navigator.onLine) {
          await customersPullToLocal().catch(() => undefined);
        }

        const localRows = await documentsListByReferenceLocal({
          module: "customer",
          referenceId,
          referenceUuid,
        });

        setRows(localRows);
      } finally {
        setLoading(false);
      }
    },
    [hasIdentity, referenceId, referenceUuid]
  );

  useEffect(() => {
    void loadRows(true);
  }, [loadRows]);

  useEffect(() => {
    if (!hasIdentity) return;

    const unsubscribe = subscribeAppEvent("documents:changed", () => {
      void loadRows(false);
    });

    const onSyncComplete = () => {
      void loadRows(false);
    };

    window.addEventListener("sync:complete", onSyncComplete as EventListener);
    return () => {
      unsubscribe();
      window.removeEventListener("sync:complete", onSyncComplete as EventListener);
    };
  }, [hasIdentity, loadRows]);

  const handleDelete = useCallback(
    async (row: SystemDocumentRow) => {
      if (!window.confirm(tr(`Delete attachment ${row.file_name}?`))) return;

      try {
        await documentDelete(row.id);
        if (typeof navigator !== "undefined" && navigator.onLine && referenceUuid) {
          await customersPullToLocal().catch(() => undefined);
        }
        await loadRows(false);
        await onDocumentsChanged?.();
        notifySuccess(tr("Attachment deleted."));
      } catch (error: unknown) {
        notifyError(error instanceof Error ? tr(error.message) : tr("Failed to delete attachment."));
      }
    },
    [loadRows, onDocumentsChanged, referenceUuid, tr]
  );

  const attachmentCount = useMemo(() => rows.length, [rows]);

  if (!hasIdentity) {
    return null;
  }

  return (
    <>
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{tr(title)}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{tr(description)}</p>
          </div>
          <Badge color="blue">
            {tr(`${attachmentCount} File${attachmentCount === 1 ? "" : "s"}`)}
          </Badge>
        </div>

        <DocumentsTable rows={rows} loading={loading} onPreview={setPreviewRow} onDelete={handleDelete} />
      </section>

      <DocumentPreviewModal row={previewRow} onClose={() => setPreviewRow(null)} />
    </>
  );
}
