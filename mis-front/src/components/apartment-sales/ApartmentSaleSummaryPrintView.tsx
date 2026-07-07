"use client";

import type { ApartmentRow, ApartmentSaleRow, CustomerRow, InstallmentRow } from "@/db/localDB";
import { toCurrency, toDateLabel } from "@/components/apartment-sales/apartment-sale.page-helpers";
import SecureQrCode from "@/components/qr/SecureQrCode";
import { useLanguage } from "../../../app/context/LanguageContext";

type Props = {
  sale: ApartmentSaleRow;
  customer?: CustomerRow | null;
  apartment?: ApartmentRow | null;
  installments?: InstallmentRow[];
};

type PaymentRowView = {
  key: string;
  label: string;
  dueDate: number | null;
  paidDate: number | null;
  amount: number;
  paid: number;
  remaining: number;
  status: "paid" | "partial" | "pending" | "overdue";
};

const LETTERHEAD_SRC = "/Letterhead01.jpg";

function buildPaymentRows(
  sale: ApartmentSaleRow,
  installments: InstallmentRow[],
  netPrice: number,
  fallbackPaidTotal: number,
  fallbackRemaining: number,
  labels: {
    installment: string;
    fullPayment: string;
    salePayment: string;
  }
): PaymentRowView[] {
  if (installments.length > 0) {
    return installments.map((row) => {
      const amount = Number(row.amount ?? 0);
      const paid = Number(row.paid_amount ?? 0);
      const remaining = Math.max(0, Number((amount - paid).toFixed(2)));
      const rowStatus = String(row.status ?? "").trim().toLowerCase();
      const status: PaymentRowView["status"] =
        paid >= amount
          ? "paid"
          : paid > 0
            ? "partial"
            : rowStatus === "overdue"
              ? "overdue"
              : "pending";

      return {
        key: row.uuid,
        label: sale.payment_type === "installment" ? `${labels.installment} ${row.installment_no}` : labels.fullPayment,
        dueDate: Number.isFinite(Number(row.due_date)) ? Number(row.due_date) : null,
        paidDate: Number.isFinite(Number(row.paid_date)) ? Number(row.paid_date) : null,
        amount,
        paid,
        remaining,
        status,
      };
    });
  }

  const fallbackStatus: PaymentRowView["status"] =
    fallbackPaidTotal >= netPrice ? "paid" : fallbackPaidTotal > 0 ? "partial" : "pending";

  return [
    {
      key: `${sale.uuid}-receipt`,
      label: sale.payment_type === "installment" ? labels.salePayment : labels.fullPayment,
      dueDate: Number.isFinite(Number(sale.first_due_date ?? sale.sale_date)) ? Number(sale.first_due_date ?? sale.sale_date) : null,
      paidDate: fallbackPaidTotal > 0 && Number.isFinite(Number(sale.sale_date)) ? Number(sale.sale_date) : null,
      amount: netPrice,
      paid: fallbackPaidTotal,
      remaining: fallbackRemaining,
      status: fallbackStatus,
    },
  ];
}

function statusLabel(status: PaymentRowView["status"], isDari: boolean): string {
  if (status === "paid") return isDari ? "پرداخت شده" : "Paid";
  if (status === "partial") return isDari ? "بخشی پرداخت شده" : "Partial";
  if (status === "overdue") return isDari ? "معوق" : "Overdue";
  return isDari ? "در انتظار" : "Pending";
}

export default function ApartmentSaleSummaryPrintView({
  sale,
  customer,
  apartment,
  installments = [],
}: Props) {
  const { isDari, t } = useLanguage();
  const saleLabel = String(sale.sale_id ?? "").trim() || sale.uuid.slice(0, 8).toUpperCase();
  const normalizedInstallments = [...installments].sort((a, b) => {
    if (a.installment_no !== b.installment_no) return a.installment_no - b.installment_no;
    return Number(a.due_date ?? 0) - Number(b.due_date ?? 0);
  });
  const netPrice = Number(sale.net_price ?? Number(sale.total_price) - Number(sale.discount));
  const fallbackPaidTotal =
    normalizedInstallments.length > 0
      ? Number(normalizedInstallments.reduce((sum, row) => sum + Number(row.paid_amount ?? 0), 0).toFixed(2))
      : sale.payment_type !== "installment" && String(sale.status ?? "").trim().toLowerCase() === "completed"
        ? netPrice
        : Number(sale.installments_paid_total ?? 0);
  const fallbackRemaining =
    String(sale.status ?? "").trim().toLowerCase() === "terminated" ||
    String(sale.status ?? "").trim().toLowerCase() === "defaulted"
      ? Math.max(0, Number(sale.remaining_debt_after_termination ?? 0))
      : Math.max(0, Number((netPrice - fallbackPaidTotal).toFixed(2)));

  const text = isDari
    ? {
        title: "رسید پرداخت فروش آپارتمان",
        subtitlePrefix: "رسید",
        customerName: "نام مشتری",
        apartmentUnit: "آپارتمان / یونت",
        phoneNo: "شماره تماس",
        altPhone: "تماس بدیل",
        address: "آدرس",
        saleStatus: "وضعیت فروش",
        receiptType: "نوع رسید",
        apartmentSalePayment: "پرداخت فروش آپارتمان",
        paymentType: "نوع پرداخت",
        deedStatus: "وضعیت سند",
        date: "تاریخ",
        serialNo: "شماره",
        item: "مورد",
        description: "تشریح",
        dueDate: "تاریخ سررسید",
        amount: "مبلغ",
        paid: "پرداخت شده",
        balance: "باقی مانده",
        status: "وضعیت",
        note: "یادداشت یا توضیحات ویژه",
        totalPrice: "قیمت مجموعی",
        discount: "تخفیف",
        netPrice: "قیمت خالص",
        received: "دریافت شده",
        paymentTypeValueInstallment: "اقساط",
        paymentTypeValueFull: "نقد",
        summarySettled: "پرداخت مشتری به طور کامل تصفیه شده است.",
        summaryPartial: "پرداخت مشتری به صورت قسمی تصفیه شده است.",
        summaryNone: "هنوز هیچ پرداختی برای مشتری ثبت نشده است.",
        installment: "قسط",
        fullPayment: "پرداخت کامل",
        salePayment: "پرداخت فروش",
        qrCaption: "برای جزئیات امن آپارتمان اسکن کنید",
        summaryTailBefore: "این پرنت از معلومات ثبت شده پرداخت فروش برای فروش",
        summaryTailAfter: "تولید شده است.",
      }
    : {
        title: "Apartment Sale Payment Receipt",
        subtitlePrefix: "Receipt",
        customerName: "Customer Name",
        apartmentUnit: "Apartment / Unit",
        phoneNo: "Phone No",
        altPhone: "Alt Phone",
        address: "Address",
        saleStatus: "Sale Status",
        receiptType: "Receipt Type",
        apartmentSalePayment: "Apartment Sale Payment",
        paymentType: "Payment Type",
        deedStatus: "Deed Status",
        date: "Date",
        serialNo: "S.No",
        item: "Item",
        description: "Description",
        dueDate: "Due Date",
        amount: "Amount",
        paid: "Paid",
        balance: "Balance",
        status: "Status",
        note: "Note or Special Comments",
        totalPrice: "Total Price",
        discount: "Discount",
        netPrice: "Net Price",
        received: "Received",
        paymentTypeValueInstallment: "Installment",
        paymentTypeValueFull: "Full",
        summarySettled: "Customer payment is fully settled.",
        summaryPartial: "Customer payment is partially settled.",
        summaryNone: "No customer payment is recorded yet.",
        installment: "Installment",
        fullPayment: "Full Payment",
        salePayment: "Sale Payment",
        qrCaption: "Scan for secure apartment details",
        summaryTailBefore: "This printout is generated from the recorded apartment sale payment data for sale",
        summaryTailAfter: ".",
      };
  const paymentRows = buildPaymentRows(sale, normalizedInstallments, netPrice, fallbackPaidTotal, fallbackRemaining, {
    installment: text.installment,
    fullPayment: text.fullPayment,
    salePayment: text.salePayment,
  });
  const paidTotal = Number(paymentRows.reduce((sum, row) => sum + row.paid, 0).toFixed(2));
  const remaining =
    String(sale.status ?? "").trim().toLowerCase() === "terminated" ||
    String(sale.status ?? "").trim().toLowerCase() === "defaulted"
      ? Math.max(0, Number(sale.remaining_debt_after_termination ?? 0))
      : Math.max(0, Number((netPrice - paidTotal).toFixed(2)));
  const latestPaymentDate = paymentRows.reduce((latest, row) => Math.max(latest, Number(row.paidDate ?? 0)), 0);
  const issueDate = latestPaymentDate || sale.sale_date || 0;
  const propertyLabel = apartment ? `${apartment.apartment_code} - Unit ${apartment.unit_number}` : `Apartment #${sale.apartment_id}`;
  const customerName = customer?.name || `Customer #${sale.customer_id}`;
  const paymentType = sale.payment_type === "installment" ? text.paymentTypeValueInstallment : text.paymentTypeValueFull;
  const qrAccessToken = String(apartment?.qr_access_token ?? "").trim() || null;
  const summaryNote =
    remaining <= 0
      ? text.summarySettled
      : paidTotal > 0
        ? text.summaryPartial
        : text.summaryNone;

  return (
    <>
      <style jsx global>{`
        @page {
          size: A4 portrait;
          margin: 0;
        }

        html,
        body {
          margin: 0;
          padding: 0;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
          font-family: "Times New Roman", Calibri, serif;
        }
      `}</style>

      <div className="min-h-screen bg-[#ece7df] p-6 print:bg-white print:p-0">
        <div className="mx-auto mb-4 flex max-w-[900px] items-center justify-between gap-3 print:hidden">
          <div>
            <div className="text-lg font-bold text-slate-900">{text.title}</div>
            <div className="text-sm text-slate-500">{`${text.subtitlePrefix} ${saleLabel}`}</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              {t("print", "Print")}
            </button>
            <button
              type="button"
              onClick={() => window.close()}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {t("close", "Close")}
            </button>
          </div>
        </div>

        <div
          className="mx-auto min-h-[297mm] w-full max-w-[210mm] bg-white bg-cover bg-no-repeat text-black shadow-[0_15px_60px_rgba(15,23,42,0.16)] print:max-w-none print:shadow-none"
          style={{ backgroundImage: `url('${LETTERHEAD_SRC}')`, backgroundPosition: "center top" }}
        >
          <div className="min-h-[297mm] px-[14mm] pb-[22mm] pt-[38mm]">
            <div className="mt-10 flex items-start justify-between gap-6">
              <div className="w-[60%]">
                <p className="text-[16px] font-bold">{text.customerName}: <span className="font-normal">{customerName}</span></p>
                <p className="mt-2 text-[16px] font-bold">{text.apartmentUnit}: <span className="font-normal">{propertyLabel}</span></p>
                <div className="mt-3">
                  <table className="w-full border-collapse text-[13px]">
                    <tbody>
                      <tr>
                        <th className="w-[28%] border border-black px-2 py-2 text-left">{text.phoneNo}:</th>
                        <td className="border border-black px-2 py-2">{customer?.phone || "-"}</td>
                      </tr>
                      <tr>
                        <th className="w-[28%] border border-black px-2 py-2 text-left">{text.altPhone}:</th>
                        <td className="border border-black px-2 py-2">{customer?.phone1 || "-"}</td>
                      </tr>
                      <tr>
                        <th className="w-[28%] border border-black px-2 py-2 text-left">{text.address}:</th>
                        <td className="border border-black px-2 py-2">{customer?.address || "-"}</td>
                      </tr>
                      <tr>
                        <th className="w-[28%] border border-black px-2 py-2 text-left">{text.saleStatus}:</th>
                        <td className="border border-black px-2 py-2">{String(sale.status ?? "-")}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="w-[32%] text-[14px]">
                  <div className="space-y-3 border border-black bg-white/70 px-3 py-3">
                  <p><span className="font-bold">{text.receiptType}:</span> {text.apartmentSalePayment}</p>
                  <p><span className="font-bold">{text.paymentType}:</span> {paymentType}</p>
                  <p><span className="font-bold">{text.deedStatus}:</span> {String(sale.deed_status ?? "not_issued")}</p>
                  <div className="mt-4 border-t border-black pt-3 text-[13px]">
                    <p><span className="font-bold">{text.date}:</span> {toDateLabel(issueDate)}</p>
                    <p className="mt-2"><span className="font-bold">{text.serialNo}:</span> {saleLabel}</p>
                  </div>
                  {qrAccessToken ? (
                    <div className="mt-4 flex justify-center border-t border-black pt-3">
                      <SecureQrCode
                        token={qrAccessToken}
                        size={104}
                        label={text.qrCaption}
                        captionClassName="max-w-[28mm] text-[10px] leading-4 text-slate-700"
                        frameClassName="border-black shadow-none"
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mt-8">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className="w-[6%] border border-black px-2 py-2 text-center">{text.item}</th>
                    <th className="w-[32%] border border-black px-2 py-2 text-left">{text.description}</th>
                    <th className="w-[12%] border border-black px-2 py-2 text-center">{text.dueDate}</th>
                    <th className="w-[14%] border border-black px-2 py-2 text-center">{text.amount}</th>
                    <th className="w-[14%] border border-black px-2 py-2 text-center">{text.paid}</th>
                    <th className="w-[14%] border border-black px-2 py-2 text-center">{text.balance}</th>
                    <th className="w-[8%] border border-black px-2 py-2 text-center">{text.status}</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentRows.map((row, index) => (
                    <tr key={row.key}>
                      <td className="border border-black px-2 py-2 text-center">{index + 1}</td>
                      <td className="border border-black px-2 py-2">{`${row.label} ${isDari ? "برای" : "for"} ${propertyLabel}`}</td>
                      <td className="border border-black px-2 py-2 text-center">{row.dueDate ? toDateLabel(row.dueDate) : "-"}</td>
                      <td className="border border-black px-2 py-2 text-center">{toCurrency(row.amount)}</td>
                      <td className="border border-black px-2 py-2 text-center">{toCurrency(row.paid)}</td>
                      <td className="border border-black px-2 py-2 text-center">{toCurrency(row.remaining)}</td>
                      <td className="border border-black px-2 py-2 text-center">{statusLabel(row.status, isDari)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-6">
              <table className="w-full border-collapse text-[13px]">
                <tbody>
                  <tr>
                    <td rowSpan={6} className="w-[63%] border border-black align-top px-3 py-3">
                      <div className="font-bold">{text.note}:</div>
                      <div className="mt-2 leading-6">
                        {summaryNote} {text.summaryTailBefore} <span className="font-semibold">{saleLabel}</span>{text.summaryTailAfter}
                      </div>
                    </td>
                    <th className="w-[17%] border border-black px-2 py-2 text-center">{text.totalPrice}</th>
                    <td className="w-[20%] border border-black px-2 py-2 text-center">{toCurrency(Number(sale.total_price ?? 0))}</td>
                  </tr>
                  <tr>
                    <th className="border border-black px-2 py-2 text-center">{text.discount}</th>
                    <td className="border border-black px-2 py-2 text-center">{toCurrency(Number(sale.discount ?? 0))}</td>
                  </tr>
                  <tr>
                    <th className="border border-black px-2 py-2 text-center">{text.netPrice}</th>
                    <td className="border border-black px-2 py-2 text-center">{toCurrency(netPrice)}</td>
                  </tr>
                  <tr>
                    <th className="border border-black px-2 py-2 text-center">{text.received}</th>
                    <td className="border border-black px-2 py-2 text-center">{toCurrency(paidTotal)}</td>
                  </tr>
                  <tr>
                    <th className="border border-black px-2 py-2 text-center">{text.balance}</th>
                    <td className="border border-black px-2 py-2 text-center">{toCurrency(remaining)}</td>
                  </tr>
                  <tr>
                    <th className="border border-black px-2 py-2 text-center">{text.paymentType}</th>
                    <td className="border border-black px-2 py-2 text-center">{paymentType}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="mt-12 flex justify-evenly text-[12px] font-semibold">
              <div className="min-w-[45mm] text-center">
                <div className="border-b border-black pb-6" />
                <p className="mt-3">{t("preparedBy", "Prepared By")}</p>
              </div>
              <div className="min-w-[45mm] text-center">
                <div className="border-b border-black pb-6" />
                <p className="mt-3">{t("customerSignature", "Customer Signature")}</p>
              </div>
              <div className="min-w-[45mm] text-center">
                <div className="border-b border-black pb-6" />
                <p className="mt-3">{t("authorizedSignature", "Authorized Signature")}</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

