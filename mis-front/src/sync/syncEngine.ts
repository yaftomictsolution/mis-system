import { db } from "@/db/localDB";
import { api } from "@/lib/api";
import { apartmentsPullToLocal } from "@/modules/apartments/apartments.repo";
import { customerAttachmentSyncPending } from "@/modules/customers/customer-attachments.repo";
import { customersPullToLocal } from "@/modules/customers/customers.repo";
import { apartmentSalePullToLocal } from "@/modules/apartment-sales/apartment-sales.repo";
import { installmentsPullToLocal } from "@/modules/installments/installments.repo";
import { accountTransactionsPullToLocal, accountsPullToLocal } from "@/modules/accounts/accounts.repo";
import {
  expenseCategoriesPullToLocal,
  expensesPullToLocal,
  receivablePayablesPullToLocal,
} from "@/modules/finance-ops/finance-ops.repo";
import { syncPendingCrmOps } from "@/modules/crm/crm.repo";
import { syncPendingDocumentOps } from "@/modules/documents/documents.repo";
import { syncPendingNotificationOps } from "@/modules/notifications/notifications.repo";
import { projectsPullToLocal } from "@/modules/projects/projects.repo";
import {
  projectContractPaymentsPullToLocal,
  projectContractsPullToLocal,
} from "@/modules/project-contracts/project-contracts.repo";
import { townshipsPullToLocal } from "@/modules/townships/townships.repo";
import { apartmentAssignmentHistoriesPullToLocal } from "@/modules/apartment-assignment-histories/apartment-assignment-histories.repo";
import { setSyncing } from "./syncStatus";
import { ensureSystemResetEpoch } from "@/modules/system-reset/system-reset";
import { syncAccountingDrafts, uploadAccountingEvidence } from "@/modules/accounting/accounting.repo";

let syncInProgress = false;
let queuePushInProgress = false;
let queuePushRequested = false;
const SYNC_PUSH_TIMEOUT_MS = 20_000;
const getApiStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } }).response?.status;
const getApiErrorMessage = (error: unknown): string => {
  const data = (error as { response?: { data?: { message?: unknown; errors?: unknown } } }).response?.data;
  if (typeof data?.message === "string" && data.message.trim()) return data.message;
  if (data?.errors && typeof data.errors === "object") {
    for (const value of Object.values(data.errors)) {
      if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    }
  }
  return error instanceof Error && error.message ? error.message : "Sync failed and will be retried.";
};

function emitQueueStatusChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sync:queue:status"));
  }
}

async function pushSyncQueue(): Promise<{ syncedAny: boolean; entities: Set<string> }> {
  const entities = new Set<string>();
  if (queuePushInProgress) {
    queuePushRequested = true;
    return { syncedAny: false, entities };
  }

  queuePushInProgress = true;
  queuePushRequested = false;
  let syncedAny = false;
  try {
    const items = await db.sync_queue.orderBy("created_at").toArray();
    for (const item of items) {
      try {
        if (item.entity === "expenses" && item.action !== "delete") {
          await uploadAccountingEvidence(item.payload as Record<string, unknown>);
        }
        await api.post("/api/sync/push", item, {
          headers: { "Idempotency-Key": item.idempotency_key },
          // A stalled request must not block every later queue item forever.
          timeout: SYNC_PUSH_TIMEOUT_MS,
        });

        if (item.id !== undefined) {
          await db.sync_queue.delete(item.id);
        }
        emitQueueStatusChanged();
        syncedAny = true;
        entities.add(item.entity);
        console.log("Synced", item.entity, item.uuid);
      } catch (error) {
        const status = getApiStatus(error);
        if (item.id !== undefined) {
          await db.sync_queue.update(item.id, {
            attempt_count: Number(item.attempt_count ?? 0) + 1,
            last_status: status ?? null,
            last_error: getApiErrorMessage(error),
            last_attempt_at: Date.now(),
          });
        }
        emitQueueStatusChanged();
        console.error("Sync failed", item, error);
        // One rejected entity must not block valid records later in the queue.
        continue;
      }
    }
  } finally {
    queuePushInProgress = false;
    if (queuePushRequested && typeof window !== "undefined" && navigator.onLine) {
      queuePushRequested = false;
      window.setTimeout(() => {
        void pushSyncQueue();
      }, 0);
    }
  }

  return { syncedAny, entities };
}

export async function runQueueSyncOnce(): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.onLine) return;
  if (!(await ensureSystemResetEpoch())) return;

  const queueResult = await pushSyncQueue();
  await syncAccountingDrafts();
  if (typeof window !== "undefined" && queueResult.syncedAny) {
    window.dispatchEvent(
      new CustomEvent("sync:complete", {
        detail: {
          syncedAny: true,
          entities: [...queueResult.entities],
          changed: true,
          queueOnly: true,
        },
      }),
    );
  }
}

export async function runSyncOnce() {
  if (!navigator.onLine) {
    console.log("Offline -> skipping sync");
    return;
  }

  if (!(await ensureSystemResetEpoch())) return;

  if (syncInProgress) {
    // Cache pulls can be slow on shared hosting. Queue writes must not wait for
    // those reads to finish, so they use their own concurrency guard.
    await pushSyncQueue();
    return;
  }

  syncInProgress = true;
  setSyncing(true);

  try {
    const queueResult = await pushSyncQueue();
    await syncAccountingDrafts();
    let syncedAny = queueResult.syncedAny;
    const syncedEntities = queueResult.entities;
    let customerPullCount = 0;
    let apartmentPullCount = 0;
    let apartmentSalePullCount = 0;
    let installmentPullCount = 0;
    let accountPullCount = 0;
    let accountTransactionPullCount = 0;
    let expenseCategoryPullCount = 0;
    let expensePullCount = 0;
    let receivablePayablePullCount = 0;
    let projectPullCount = 0;
    let townshipPullCount = 0;
    let projectContractPullCount = 0;
    let projectContractPaymentPullCount = 0;
    let apartmentAssignmentHistoryPullCount = 0;
    const attachmentResult = await customerAttachmentSyncPending();
    if (attachmentResult.synced > 0) {
      syncedAny = true;
    }

    try {
        const [
          apartmentsResult,
          customersResult,
          apartmentSalesResult,
          installmentsResult,
          accountsResult,
          accountTransactionsResult,
          expenseCategoriesResult,
          expensesResult,
          receivablePayablesResult,
          projectsResult,
          townshipsResult,
          projectContractsResult,
          projectContractPaymentsResult,
          apartmentAssignmentHistoriesResult,
        ] = await Promise.all([
          apartmentsPullToLocal(),
          customersPullToLocal(),
          apartmentSalePullToLocal(),
          installmentsPullToLocal(),
          accountsPullToLocal(),
          accountTransactionsPullToLocal(),
          expenseCategoriesPullToLocal(),
          expensesPullToLocal(),
          receivablePayablesPullToLocal(),
          projectsPullToLocal(),
          townshipsPullToLocal(),
          projectContractsPullToLocal(),
          projectContractPaymentsPullToLocal(),
          apartmentAssignmentHistoriesPullToLocal(),
        ]);
        apartmentPullCount = Number(apartmentsResult?.pulled ?? 0);
        customerPullCount = Number(customersResult?.pulled ?? 0);
        apartmentSalePullCount = Number(apartmentSalesResult?.pulled ?? 0);
        installmentPullCount = Number(installmentsResult?.pulled ?? 0);
        accountPullCount = Number(accountsResult?.pulled ?? 0);
        accountTransactionPullCount = Number(accountTransactionsResult?.pulled ?? 0);
        expenseCategoryPullCount = Number(expenseCategoriesResult?.pulled ?? 0);
        expensePullCount = Number(expensesResult?.pulled ?? 0);
        receivablePayablePullCount = Number(receivablePayablesResult?.pulled ?? 0);
        projectPullCount = Number(projectsResult?.pulled ?? 0);
        townshipPullCount = Number(townshipsResult?.pulled ?? 0);
        projectContractPullCount = Number(projectContractsResult?.pulled ?? 0);
        projectContractPaymentPullCount = Number(projectContractPaymentsResult?.pulled ?? 0);
        apartmentAssignmentHistoryPullCount = Number(apartmentAssignmentHistoriesResult?.pulled ?? 0);
        if (apartmentPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("apartments");
        }
        if (customerPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("customers");
        }
        if (apartmentSalePullCount > 0) {
          syncedAny = true;
          syncedEntities.add("apartment_sales");
        }
        if (installmentPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("installments");
        }
        if (accountPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("accounts");
        }
        if (accountTransactionPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("account_transactions");
        }
        if (expenseCategoryPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("expense_categories");
        }
        if (expensePullCount > 0) {
          syncedAny = true;
          syncedEntities.add("expenses");
        }
        if (receivablePayablePullCount > 0) {
          syncedAny = true;
          syncedEntities.add("receivable_payables");
        }
        if (projectPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("projects");
        }
        if (townshipPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("townships");
        }
        if (projectContractPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("project_contracts");
        }
        if (projectContractPaymentPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("project_contract_payments");
        }
        if (apartmentAssignmentHistoryPullCount > 0) {
          syncedAny = true;
          syncedEntities.add("apartment_assignment_histories");
        }
    } catch (error) {
      console.warn("Entity pull before module-op sync failed", error);
    }

    for (const syncModule of [syncPendingDocumentOps, syncPendingCrmOps, syncPendingNotificationOps]) {
      const result = await syncModule();
      if (result.synced > 0) {
        syncedAny = true;
      }
    }

    if (typeof window !== "undefined" && syncedAny) {
      window.dispatchEvent(
        new CustomEvent("sync:complete", {
          detail: {
            syncedAny,
            entities: [...syncedEntities],
            changed: syncedAny,
            pulls: {
              apartments: apartmentPullCount,
              customers: customerPullCount,
              apartment_sales: apartmentSalePullCount,
              installments: installmentPullCount,
              accounts: accountPullCount,
              account_transactions: accountTransactionPullCount,
              expense_categories: expenseCategoryPullCount,
              expenses: expensePullCount,
              receivable_payables: receivablePayablePullCount,
              projects: projectPullCount,
              townships: townshipPullCount,
              project_contracts: projectContractPullCount,
              project_contract_payments: projectContractPaymentPullCount,
              apartment_assignment_histories: apartmentAssignmentHistoryPullCount,
            },
          },
        }),
      );
    }
  } finally {
    setSyncing(false);
    syncInProgress = false;

    // A record may be queued while a long pull is already running. Process only
    // fresh, unattempted work immediately; failed records wait for a normal retry.
    const unattempted = await db.sync_queue
      .filter((item) => Number(item.attempt_count ?? 0) === 0)
      .first()
      .catch(() => undefined);
    if (unattempted && typeof window !== "undefined" && navigator.onLine) {
      window.setTimeout(() => {
        void runQueueSyncOnce();
      }, 0);
    }
  }
}

