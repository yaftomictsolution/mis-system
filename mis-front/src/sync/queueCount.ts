import { db } from "@/db/localDB";
import { accountingDrafts } from "@/modules/accounting/accounting.repo";

export type QueueSummary = {
  count: number;
  failed: number;
  lastError: string | null;
};

export async function getQueueSummary(): Promise<QueueSummary> {
  const [syncRows, attachmentRows, accountingRows] = await Promise.all([
    db.sync_queue.toArray(),
    db.pending_attachments.toArray().catch(() => []),
    accountingDrafts().catch(() => []),
  ]);
  const failedRows = [...syncRows, ...attachmentRows, ...accountingRows]
    .filter((row) => Boolean(row.last_error))
    .sort((a, b) => Number(b.last_attempt_at ?? 0) - Number(a.last_attempt_at ?? 0));

  return {
    count: syncRows.length + attachmentRows.length + accountingRows.length,
    failed: failedRows.length,
    lastError: failedRows[0]
      ? `${"entity" in failedRows[0] ? failedRows[0].entity : "path" in failedRows[0] ? `accounting/${failedRows[0].path}` : "attachment"}: ${failedRows[0].last_error}`
      : null,
  };
}

export async function getQueueCount() {
  return (await getQueueSummary()).count;
}
