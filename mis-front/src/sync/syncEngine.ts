import { db } from "@/db/localDB";
import { api } from "@/lib/api";
import { apartmentsPullToLocal } from "@/modules/apartments/apartments.repo";
import {
  customerAttachmentDropByCustomerUuid,
  customerAttachmentSyncPending,
} from "@/modules/customers/customer-attachments.repo";
import { customersPullToLocal } from "@/modules/customers/customers.repo";
import { apartmentSalePullToLocal } from "@/modules/apartment-sales/apartment-sales.repo";
import { installmentsPullToLocal } from "@/modules/installments/installments.repo";
import { accountTransactionsPullToLocal, accountsPullToLocal } from "@/modules/accounts/accounts.repo";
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

let syncInProgress = false;
const isNonRetryableSyncError = (status?: number) => status === 409 || status === 422;
const getApiStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } }).response?.status;

export async function runSyncOnce() {
  if (syncInProgress) {
    return;
  }

  if (!navigator.onLine) {
    console.log("Offline -> skipping sync");
    return;
  }

  syncInProgress = true;
  setSyncing(true);

  try {
    let syncedAny = false;
    let hasRetryableFailure = false;
    const syncedEntities = new Set<string>();
    let customerPullCount = 0;
    let apartmentPullCount = 0;
    let apartmentSalePullCount = 0;
    let installmentPullCount = 0;
    let accountPullCount = 0;
    let accountTransactionPullCount = 0;
    let projectPullCount = 0;
    let townshipPullCount = 0;
    let projectContractPullCount = 0;
    let projectContractPaymentPullCount = 0;
    let apartmentAssignmentHistoryPullCount = 0;
    const items = await db.sync_queue.orderBy("created_at").toArray();

    for (const item of items) {
      try {
        await api.post("/api/sync/push", item, {
          headers: { "Idempotency-Key": item.idempotency_key },
        });

        if (item.id !== undefined) {
          await db.sync_queue.delete(item.id);
        }
        syncedAny = true;
        syncedEntities.add(item.entity);
        console.log("Synced", item.entity, item.uuid);
      } catch (error) {
        const status = getApiStatus(error);
        if (isNonRetryableSyncError(status)) {
          if (item.id !== undefined) {
            await db.sync_queue.delete(item.id);
          }
          if (item.entity === "customers") {
            await customerAttachmentDropByCustomerUuid(item.uuid);
          }
          console.warn("Dropped non-retryable sync item", item.entity, item.uuid, status);
          continue;
        }
        console.error("Sync failed", item, error);
        hasRetryableFailure = true;
        break;
      }
    }

    if (!hasRetryableFailure) {
      const attachmentResult = await customerAttachmentSyncPending();
      if (attachmentResult.synced > 0) {
        syncedAny = true;
      }
    }

    if (!hasRetryableFailure) {
      try {
        const [
          apartmentsResult,
          customersResult,
          apartmentSalesResult,
          installmentsResult,
          accountsResult,
          accountTransactionsResult,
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
    }

    if (!hasRetryableFailure) {
      for (const syncModule of [syncPendingDocumentOps, syncPendingCrmOps, syncPendingNotificationOps]) {
        const result = await syncModule();
        if (result.synced > 0) {
          syncedAny = true;
        }
        if (result.retryableFailure) {
          hasRetryableFailure = true;
          break;
        }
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
  }
}

