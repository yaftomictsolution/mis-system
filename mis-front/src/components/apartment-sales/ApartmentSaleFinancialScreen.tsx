"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import RequirePermission from "@/components/auth/RequirePermission";
import { Badge } from "@/components/ui/Badge";
import { PageHeader } from "@/components/ui/PageHeader";
import { DocumentPreviewModal } from "@/components/documents/DocumentPreviewModal";
import { DocumentsTable } from "@/components/documents/DocumentsTable";
import ApartmentSaleFinancialPanel, {
  createEmptyFinancialForm,
  createEmptyReceiptForm,
  toFinancialForm,
  type CompanyInstallmentPaymentRow,
  type FinancialFormData,
  type ReceiptFormData,
} from "@/components/apartment-sales/ApartmentSaleFinancialPanel";
import type { AccountRow, ApartmentSaleFinancialRow, ApartmentSaleRow, InstallmentRow } from "@/db/localDB";
import { subscribeAppEvent } from "@/lib/appEvents";
import { notifyError, notifySuccess } from "@/lib/notify";
import {
  apartmentSaleGetLocal,
  apartmentSaleIssueDeed,
  apartmentSalePullToLocal,
} from "@/modules/apartment-sales/apartment-sales.repo";
import {
  apartmentSaleFinancialGetLocal,
  apartmentSaleFinancialUpdateLocal,
} from "@/modules/apartment-sale-financials/apartment-sale-financials.repo";
import { installmentsListLocal, installmentsPullToLocal } from "@/modules/installments/installments.repo";
import { accountsListLocal, accountsPullToLocal } from "@/modules/accounts/accounts.repo";
import {
  municipalityLetterGenerate,
  municipalityLetterGet,
  municipalityReceiptCreate,
  municipalityReceiptList,
  type MunicipalityLetter,
  type MunicipalityReceipt,
} from "@/modules/apartment-sale-financials/municipality-workflow.repo";
import { documentDelete, documentUpload, documentsListByReferenceLocal, type SystemDocumentRow } from "@/modules/documents/documents.repo";

const COMPANY_SHARE_RATIO = 0.85;

function toMoney(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(2));
}

function sanitizeAttachmentToken(value: string): string {
  const normalized = value
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);

  return normalized || "municipality_receipt";
}

function prepareMunicipalityReceiptAttachment(receipt: MunicipalityReceipt, file: File): File {
  const receiptToken = sanitizeAttachmentToken(receipt.receipt_no || receipt.uuid || "municipality_receipt");
  const nextName = file.name.startsWith(`${receiptToken}_`) ? file.name : `${receiptToken}_${file.name}`;

  if (nextName === file.name) {
    return file;
  }

  return new File([file], nextName, {
    type: file.type,
    lastModified: file.lastModified,
  });
}

function toCompanyInstallmentRow(item: InstallmentRow): CompanyInstallmentPaymentRow {
  const installmentAmount = toMoney(item.amount ?? 0);
  const paidAmount = toMoney(item.paid_amount ?? 0);
  const companyShareAmount = toMoney(installmentAmount * COMPANY_SHARE_RATIO);
  const companySharePaid = toMoney(paidAmount * COMPANY_SHARE_RATIO);
  const companyShareRemaining = toMoney(Math.max(0, companyShareAmount - companySharePaid));

  return {
    uuid: item.uuid,
    installment_no: item.installment_no,
    due_date: item.due_date,
    amount: installmentAmount,
    paid_amount: paidAmount,
    status: item.status,
    company_share_amount: companyShareAmount,
    company_share_paid: companySharePaid,
    company_share_remaining: companyShareRemaining,
  };
}

export default function ApartmentSaleFinancialScreen({ saleUuid }: { saleUuid: string }) {
  const [sale, setSale] = useState<ApartmentSaleRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [financial, setFinancial] = useState<ApartmentSaleFinancialRow | null>(null);
  const [financialForm, setFinancialForm] = useState<FinancialFormData>(createEmptyFinancialForm());
  const [financialLoading, setFinancialLoading] = useState(false);
  const [financialSaving, setFinancialSaving] = useState(false);
  const [financialError, setFinancialError] = useState<string | null>(null);
  const [municipalityLetter, setMunicipalityLetter] = useState<MunicipalityLetter | null>(null);
  const [letterLoading, setLetterLoading] = useState(false);
  const [letterError, setLetterError] = useState<string | null>(null);
  const [receiptRows, setReceiptRows] = useState<MunicipalityReceipt[]>([]);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptSaving, setReceiptSaving] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptForm, setReceiptForm] = useState<ReceiptFormData>(createEmptyReceiptForm());
  const [accountOptions, setAccountOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [companyInstallmentRows, setCompanyInstallmentRows] = useState<CompanyInstallmentPaymentRow[]>([]);
  const [companyInstallmentLoading, setCompanyInstallmentLoading] = useState(false);
  const [deedIssuing, setDeedIssuing] = useState(false);
  const [attachments, setAttachments] = useState<SystemDocumentRow[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(false);
  const [previewRow, setPreviewRow] = useState<SystemDocumentRow | null>(null);

  const loadSaleLocal = useCallback(async () => {
    if (!saleUuid) return null;
    const row = await apartmentSaleGetLocal(saleUuid);
    if (!row) return null;
    setSale(row);
    return row;
  }, [saleUuid]);

  const loadAccountOptions = useCallback(async () => {
    const accountPage = await accountsListLocal({ page: 1, pageSize: 500 });
    setAccountOptions(
      accountPage.items
        .filter((item: AccountRow) => Number(item.id) > 0 && item.status === "active")
        .map((item: AccountRow) => ({
          value: String(item.id),
          label: `${item.name} (${item.currency}) - ${new Intl.NumberFormat("en-US", {
            style: "currency",
            currency: String(item.currency || "USD").toUpperCase(),
            maximumFractionDigits: 2,
          }).format(Number(item.current_balance ?? 0))}`,
        }))
        .sort((a, b) => a.label.localeCompare(b.label))
    );
  }, []);

  const loadSaleAttachments = useCallback(async (saleRow?: ApartmentSaleRow | null) => {
    const targetSale = saleRow ?? (saleUuid ? await apartmentSaleGetLocal(saleUuid) : null);
    if (!targetSale) {
      setAttachments([]);
      return;
    }

    setAttachmentsLoading(true);
    try {
      const rows = await documentsListByReferenceLocal({
        module: "apartment_sale",
        referenceId: typeof targetSale.id === "number" ? targetSale.id : null,
        referenceUuid: targetSale.uuid,
      });
      setAttachments(rows);
    } finally {
      setAttachmentsLoading(false);
    }
  }, [saleUuid]);

  const loadFinancialEditor = useCallback(async (options: { soft?: boolean } = {}) => {
    if (!saleUuid) return;
    const soft = options.soft ?? false;

    if (!soft) {
      setFinancialLoading(true);
      setLetterLoading(true);
      setReceiptLoading(true);
      setCompanyInstallmentLoading(true);
      setFinancialError(null);
      setLetterError(null);
      setReceiptError(null);
    }

    const financialPromise = apartmentSaleFinancialGetLocal(saleUuid)
      .then((row) => {
        if (!row) {
          setFinancial(null);
          setFinancialForm(createEmptyFinancialForm());
          return;
        }
        setFinancial(row);
        setFinancialForm(toFinancialForm(row));
      })
      .catch((error: unknown) => {
        setFinancial(null);
        setFinancialError(error instanceof Error ? error.message : "Failed to load sale financials.");
      })
      .finally(() => setFinancialLoading(false));

    const letterPromise = municipalityLetterGet(saleUuid)
      .then((letter) => setMunicipalityLetter(letter))
      .catch((error: unknown) => {
        setMunicipalityLetter(null);
        setLetterError(error instanceof Error ? error.message : "Failed to load municipality letter.");
      })
      .finally(() => setLetterLoading(false));

    const receiptPromise = municipalityReceiptList(saleUuid)
      .then((rows) => setReceiptRows(rows))
      .catch((error: unknown) => {
        setReceiptRows([]);
        setReceiptError(error instanceof Error ? error.message : "Failed to load municipality receipts.");
      })
      .finally(() => setReceiptLoading(false));

    const companyInstallmentPromise = (async () => {
      const allRows: InstallmentRow[] = [];
      let page = 1;
      while (true) {
        const local = await installmentsListLocal({ saleUuid, page, pageSize: 100 });
        allRows.push(...local.items);
        if (!local.hasMore) break;
        page += 1;
      }

      const rows = allRows
        .sort((a, b) => (a.installment_no ?? 0) - (b.installment_no ?? 0))
        .map(toCompanyInstallmentRow);
      setCompanyInstallmentRows(rows);
    })()
      .catch(() => setCompanyInstallmentRows([]))
      .finally(() => setCompanyInstallmentLoading(false));

    await Promise.all([financialPromise, letterPromise, receiptPromise, companyInstallmentPromise]);
  }, [saleUuid]);

  const refresh = useCallback(async () => {
    if (!saleUuid) {
      setLoadError("Sale uuid is missing.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      try {
        await Promise.all([apartmentSalePullToLocal(), installmentsPullToLocal(), accountsPullToLocal()]);
      } catch {}
      await loadAccountOptions();
      const row = await loadSaleLocal();
      if (!row) {
        setLoadError("Sale not found.");
        return;
      }
      await Promise.all([loadFinancialEditor(), loadSaleAttachments(row)]);
    } finally {
      setLoading(false);
    }
  }, [loadAccountOptions, loadFinancialEditor, loadSaleAttachments, loadSaleLocal, saleUuid]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const reload = () => {
      void (async () => {
        const row = await loadSaleLocal();
        if (!row) return;
        await loadAccountOptions();
        await Promise.all([loadFinancialEditor({ soft: true }), loadSaleAttachments(row)]);
      })();
    };

    const unsubscribeDocuments = subscribeAppEvent("documents:changed", reload);
    const unsubscribeSales = subscribeAppEvent("apartment_sales:changed", reload);
    window.addEventListener("sync:complete", reload as EventListener);

    return () => {
      unsubscribeDocuments();
      unsubscribeSales();
      window.removeEventListener("sync:complete", reload as EventListener);
    };
  }, [loadAccountOptions, loadFinancialEditor, loadSaleAttachments, loadSaleLocal]);

  const deedStatus = useMemo(() => String(sale?.deed_status ?? "not_issued").trim().toLowerCase(), [sale?.deed_status]);
  const workflowBlockedReason = useMemo(() => {
    if (!sale) return "Sale not found.";
    const saleStatus = String(sale.status ?? "").trim().toLowerCase();
    if (saleStatus === "pending") {
      return "Admin approval is required before payments, municipality receipts, and deed workflow can continue.";
    }
    if (saleStatus === "cancelled") {
      return "This sale was rejected and cancelled. Payment and municipality workflow are locked.";
    }
    if (saleStatus === "terminated" || saleStatus === "defaulted") {
      return "This sale is closed. Payment and municipality workflow are locked.";
    }
    return null;
  }, [sale]);
  const deedIssuedAtLabel = useMemo(() => {
    if (!sale?.deed_issued_at || !Number.isFinite(sale.deed_issued_at)) return "-";
    return new Date(sale.deed_issued_at).toLocaleString();
  }, [sale?.deed_issued_at]);

  const deedBlockReason = useMemo(() => {
    if (!sale) return "Sale not found.";
    if (deedStatus === "issued") return "Ownership deed already issued.";
    if (String(sale.status ?? "").trim().toLowerCase() !== "completed") {
      return "Sale status must be completed before deed issuance.";
    }
    if (!financial) return "Financial breakdown is required.";
    if (financial.customer_debt > 0) return "Customer debt must be 0 before issuing deed.";
    if (financial.remaining_municipality > 0) return "Remaining municipality amount must be 0 before issuing deed.";
    return null;
  }, [deedStatus, financial, sale]);
  const canIssueDeed = !deedBlockReason;

  const handleFinancialSave = useCallback(async () => {
    if (!saleUuid || financialSaving) return;

    const deliveredToMunicipality = Number(financialForm.delivered_to_municipality || 0);
    const discountOrDeduction = Number(financialForm.discount_or_contractor_deduction || 0);

    if (!Number.isFinite(deliveredToMunicipality) || deliveredToMunicipality < 0) {
      setFinancialError("Delivered to municipality must be 0 or a positive number.");
      return;
    }
    if (!Number.isFinite(discountOrDeduction) || discountOrDeduction < 0) {
      setFinancialError("Discount/contractor deduction must be 0 or a positive number.");
      return;
    }

    setFinancialSaving(true);
    setFinancialError(null);
    try {
      const saved = await apartmentSaleFinancialUpdateLocal(saleUuid, {
        delivered_to_municipality: deliveredToMunicipality,
        discount_or_contractor_deduction: discountOrDeduction,
      });
      setFinancial(saved);
      setFinancialForm(toFinancialForm(saved));
      await loadSaleLocal();
      notifySuccess("Financial breakdown updated.");
    } catch (error: unknown) {
      setFinancialError(error instanceof Error ? error.message : "Failed to save sale financials.");
    } finally {
      setFinancialSaving(false);
    }
  }, [financialForm, financialSaving, loadSaleLocal, saleUuid]);

  const handleLetterGenerate = useCallback(async () => {
    if (!saleUuid) return;
    setLetterLoading(true);
    setLetterError(null);
    try {
      const letter = await municipalityLetterGenerate(saleUuid);
      setMunicipalityLetter(letter);
      notifySuccess("Municipality payment letter generated.");
    } catch (error: unknown) {
      setLetterError(error instanceof Error ? error.message : "Failed to generate municipality letter.");
    } finally {
      setLetterLoading(false);
    }
  }, [saleUuid]);

  const handleLetterPrint = useCallback(() => {
    if (!municipalityLetter?.printable_html) {
      setLetterError("Letter content is not available.");
      return;
    }
    const popup = window.open("", "_blank", "width=900,height=700");
    if (!popup) {
      setLetterError("Unable to open print window. Please allow popups and try again.");
      return;
    }
    popup.document.open();
    popup.document.write(municipalityLetter.printable_html);
    popup.document.close();
    popup.focus();
    popup.print();
  }, [municipalityLetter]);

  const handleDeleteAttachment = useCallback(
    async (row: SystemDocumentRow) => {
      if (!window.confirm(`Delete attachment ${row.file_name}?`)) {
        return;
      }

      try {
        await documentDelete(row.id);
        if (previewRow?.id === row.id) {
          setPreviewRow(null);
        }
        await loadSaleAttachments();
        notifySuccess("Attachment deleted.");
      } catch (error: unknown) {
        notifyError(error instanceof Error ? error.message : "Failed to delete attachment.");
      }
    },
    [loadSaleAttachments, previewRow?.id]
  );

  const uploadMunicipalityReceiptAttachments = useCallback(
    async (receipt: MunicipalityReceipt, files: File[]): Promise<void> => {
      if (files.length === 0) {
        throw new Error("Choose one or more attachment files.");
      }

      const preparedFiles = files.map((file) => prepareMunicipalityReceiptAttachment(receipt, file));
      const attachmentResults = await Promise.allSettled(
        preparedFiles.map((file) =>
          documentUpload({
            module: "apartment_sale",
            documentType: "municipality_receipt",
            documentTypeLabel: "Municipality Receipt",
            referenceId: receipt.apartment_sale_id || sale?.id,
            referenceUuid: saleUuid,
            referenceLabel: sale?.sale_id || sale?.uuid || saleUuid,
            file,
          })
        )
      );

      const succeeded = attachmentResults.filter((result) => result.status === "fulfilled").length;
      const failed = attachmentResults.length - succeeded;

      await loadSaleAttachments();

      if (failed === 0) {
        notifySuccess(
          `${succeeded} municipality receipt attachment${succeeded === 1 ? "" : "s"} linked successfully.`
        );
        return;
      }

      if (succeeded === 0) {
        throw new Error(
          `${failed} municipality receipt attachment${failed === 1 ? "" : "s"} could not be linked right now.`
        );
      }

      notifyError(
        `${failed} municipality receipt attachment${failed === 1 ? "" : "s"} could not be linked. ${succeeded} attachment${succeeded === 1 ? "" : "s"} uploaded successfully.`
      );
    },
    [loadSaleAttachments, sale?.id, sale?.sale_id, sale?.uuid, saleUuid]
  );

  const handleReceiptSave = useCallback(async (): Promise<boolean> => {
    if (!saleUuid || receiptSaving) return false;
    const amount = Number(receiptForm.amount);
    const remainingMunicipality = Number(financial?.remaining_municipality ?? 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      setReceiptError("Receipt amount must be greater than 0.");
      return false;
    }
    if (!Number.isFinite(remainingMunicipality) || remainingMunicipality <= 0) {
      setReceiptError("Municipality share is already fully paid.");
      return false;
    }
    if (amount > remainingMunicipality) {
      setReceiptError(`Amount cannot exceed remaining municipality (${remainingMunicipality.toFixed(2)}).`);
      return false;
    }
    const accountId = Number(receiptForm.account_id);
    if (!Number.isFinite(accountId) || accountId <= 0) {
      setReceiptError("Payment account is required.");
      return false;
    }

    setReceiptSaving(true);
    setReceiptError(null);
    try {
      const saved = await municipalityReceiptCreate(saleUuid, {
        amount,
        payment_date: receiptForm.payment_date,
        payment_method: receiptForm.payment_method,
        account_id: accountId,
        receipt_no: receiptForm.receipt_no.trim() || undefined,
        notes: receiptForm.notes.trim() || undefined,
      });
      setReceiptRows((prev) => [saved.receipt, ...prev]);
      if (saved.financial) {
        setFinancial(saved.financial);
        setFinancialForm(toFinancialForm(saved.financial));
      } else {
        const localFinancial = await apartmentSaleFinancialGetLocal(saleUuid);
        if (localFinancial) {
          setFinancial(localFinancial);
          setFinancialForm(toFinancialForm(localFinancial));
        }
      }
      if (saved.letter) {
        setMunicipalityLetter(saved.letter);
      }

      if (receiptForm.attachment_files.length > 0) {
        try {
          await uploadMunicipalityReceiptAttachments(saved.receipt, receiptForm.attachment_files);
        } catch (error: unknown) {
          notifyError(
            `${error instanceof Error ? error.message : "Municipality receipt attachments could not be linked right now."} The receipt itself was saved successfully.`
          );
        }
      }

      setReceiptForm(createEmptyReceiptForm());
      await loadSaleLocal();
      notifySuccess("Municipality receipt saved.");
      return true;
    } catch (error: unknown) {
      setReceiptError(error instanceof Error ? error.message : "Failed to save municipality receipt.");
      return false;
    } finally {
      setReceiptSaving(false);
    }
  }, [financial?.remaining_municipality, loadSaleLocal, receiptForm, receiptSaving, saleUuid, uploadMunicipalityReceiptAttachments]);

  const handleIssueDeed = useCallback(async () => {
    if (!saleUuid || deedIssuing) return;
    setDeedIssuing(true);
    setFinancialError(null);
    try {
      const saved = await apartmentSaleIssueDeed(saleUuid);
      setSale(saved);
      await loadFinancialEditor();
      notifySuccess(`Ownership deed issued for ${saved.sale_id || saved.uuid}.`);
    } catch (error: unknown) {
      setFinancialError(error instanceof Error ? error.message : "Failed to issue ownership deed.");
    } finally {
      setDeedIssuing(false);
    }
  }, [deedIssuing, loadFinancialEditor, saleUuid]);

  return (
    <RequirePermission permission={["sales.create", "sales.approve", "installments.pay", "accounts.view"]}>
      <div className="mx-auto max-w-[1600px] p-6 lg:p-8">
        <PageHeader
          title="Sale Financial Breakdown"
          subtitle={sale ? `Sale ${sale.sale_id || sale.uuid}` : "Manage municipality receipts and deed issuance"}
        >
          <div className="flex items-center gap-2">
            {sale && (
              <Link
                href={`/apartment-sales/${sale.uuid}/history`}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
              >
                History
              </Link>
            )}
            <Link
              href="/apartment-sales"
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
            >
              Back To Sales
            </Link>
          </div>
        </PageHeader>

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500 dark:border-[#2a2a3e] dark:bg-[#12121a]">
            Loading financial page...
          </div>
        ) : loadError || !sale ? (
          <div className="rounded-xl border border-red-200 bg-white p-6 text-sm text-red-600 dark:border-red-500/30 dark:bg-[#12121a]">
            {loadError ?? "Sale not found."}
          </div>
        ) : (
          <div className="space-y-6">
            <ApartmentSaleFinancialPanel
              open
              financialLoading={financialLoading}
              financial={financial}
              financialForm={financialForm}
              financialSaving={financialSaving}
              financialError={financialError}
              onFinancialFormChange={setFinancialForm}
              onFinancialReset={() => {
                if (!financial) return;
                setFinancialForm(toFinancialForm(financial));
                setFinancialError(null);
              }}
              onFinancialSave={() => {
                void handleFinancialSave();
              }}
              deedStatus={deedStatus}
              deedIssuedAtLabel={deedIssuedAtLabel}
              saleLabel={sale.sale_id || sale.uuid}
              workflowBlockedReason={workflowBlockedReason}
              deedBlockReason={deedBlockReason}
              canIssueDeed={canIssueDeed}
              deedIssuing={deedIssuing}
              onIssueDeed={() => {
                void handleIssueDeed();
              }}
              showIssueDeedAction={false}
              municipalityLetter={municipalityLetter}
              letterLoading={letterLoading}
              letterError={letterError}
              onGenerateLetter={() => {
                void handleLetterGenerate();
              }}
              onPrintLetter={handleLetterPrint}
              receiptForm={receiptForm}
              receiptRows={receiptRows}
              accountOptions={accountOptions}
              receiptLoading={receiptLoading}
              receiptSaving={receiptSaving}
              receiptError={receiptError}
              onReceiptFormChange={setReceiptForm}
              onReceiptSave={handleReceiptSave}
              onReceiptAttachmentSave={uploadMunicipalityReceiptAttachments}
              companyInstallmentRows={companyInstallmentRows}
              companyInstallmentLoading={companyInstallmentLoading}
            />

            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-[#2a2a3e] dark:bg-[#12121a]">
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">Sale Attachments</h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Preview, download, and delete every file uploaded for this sale, including sale creation files and municipality receipt attachments.
                  </p>
                </div>
                <Badge color="blue">{attachments.length} File{attachments.length === 1 ? "" : "s"}</Badge>
              </div>

              <DocumentsTable
                rows={attachments}
                loading={attachmentsLoading}
                onPreview={setPreviewRow}
                onDelete={handleDeleteAttachment}
              />
            </section>

            <DocumentPreviewModal row={previewRow} onClose={() => setPreviewRow(null)} />
          </div>
        )}
      </div>
    </RequirePermission>
  );
}



