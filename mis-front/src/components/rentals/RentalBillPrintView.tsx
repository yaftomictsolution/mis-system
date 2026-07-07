"use client";

import type { ApartmentRow, ApartmentRentalRow, CustomerRow, RentalPaymentRow } from "@/db/localDB";
import LetterheadPrintShell from "@/components/print/LetterheadPrintShell";
import { useLanguage } from "../../../app/context/LanguageContext";

type Props = {
  rental: ApartmentRentalRow;
  payment: RentalPaymentRow;
  apartment: ApartmentRow | null;
  customer: CustomerRow | null;
};

function money(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function dateLabel(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "-";
  return new Date(value).toLocaleDateString();
}

function paymentTypeLabel(value: string | null | undefined, isDari: boolean): string {
  const type = String(value ?? "").trim().toLowerCase();
  if (type === "advance") return isDari ? "پیش پرداخت" : "Advance";
  if (type === "late_fee") return isDari ? "جریمه تاخیر" : "Late Fee";
  if (type === "adjustment") return isDari ? "تعدیل" : "Adjustment";
  return isDari ? "ماهانه" : "Monthly";
}

function statusLabel(value: string | null | undefined, isDari: boolean): string {
  const status = String(value ?? "").trim().toLowerCase();
  if (status === "pending" || status === "pending_admin_approval") return isDari ? "در انتظار تایید مدیر" : "Pending Admin Approval";
  if (status === "approved_for_payment") return isDari ? "تایید شده برای پرداخت" : "Approved For Payment";
  if (status === "paid") return isDari ? "پرداخت شده" : "Paid";
  if (status === "partial") return isDari ? "بخشی پرداخت شده" : "Partial";
  if (status === "rejected") return isDari ? "رد شده" : "Rejected";
  return isDari ? "در انتظار" : "Pending";
}

export default function RentalBillPrintView({
  rental,
  payment,
  apartment,
  customer,
}: Props) {
  const { isDari, t } = useLanguage();
  const billLabel = String(payment.bill_no ?? "").trim() || `RBL-${payment.uuid.slice(0, 8).toUpperCase()}`;
  const rentalLabel = String(rental.rental_id ?? "").trim() || rental.uuid.slice(0, 8).toUpperCase();
  const customerName = customer?.name || rental.tenant_name || `Customer #${rental.tenant_id}`;
  const propertyLabel = apartment
    ? `${apartment.apartment_code} - Unit ${apartment.unit_number}`
    : rental.apartment_code || `Apartment #${rental.apartment_id}`;
  const issueDate = payment.bill_generated_at ?? payment.created_at ?? payment.updated_at;
  const balance = Math.max(
    0,
    Number(
      payment.remaining_amount ??
        Math.max(0, Number(payment.amount_due ?? 0) - Number(payment.amount_paid ?? 0))
    )
  );
  const note =
    payment.notes ||
    "This bill must be approved by admin before finance or admin can process payment and continue the rental workflow.";
  const text = isDari
    ? {
        title: "بل کرایه آپارتمان",
        subtitlePrefix: "بل",
        customerName: "نام مشتری",
        apartmentUnit: "آپارتمان / یونت",
        rentalNo: "نمبر کرایه",
        phoneNo: "شماره تماس",
        email: "ایمیل",
        contractPeriod: "دوره قرارداد",
        receiptType: "نوع رسید",
        rentalBill: "بل کرایه آپارتمان",
        paymentType: "نوع پرداخت",
        billStatus: "وضعیت بل",
        date: "تاریخ",
        serialNo: "شماره",
        dueDate: "تاریخ سررسید",
        item: "مورد",
        description: "تشریح",
        amountDue: "مبلغ قابل پرداخت",
        paid: "پرداخت شده",
        balance: "باقی مانده",
        status: "وضعیت",
        note: "یادداشت یا توضیحات ویژه",
        monthlyRent: "کرایه ماهوار",
        advanceRequired: "پیش پرداخت لازم",
        advancePaid: "پیش پرداخت شده",
        currentBill: "بل فعلی",
        paidOnBill: "پرداخت روی بل",
        outstanding: "باقی مانده",
        to: "تا",
        billFor: "بل برای",
      }
    : {
        title: "Apartment Rental Bill",
        subtitlePrefix: "Bill",
        customerName: "Customer Name",
        apartmentUnit: "Apartment / Unit",
        rentalNo: "Rental No",
        phoneNo: "Phone No",
        email: "Email",
        contractPeriod: "Contract Period",
        receiptType: "Receipt Type",
        rentalBill: "Apartment Rental Bill",
        paymentType: "Payment Type",
        billStatus: "Bill Status",
        date: "Date",
        serialNo: "S.No",
        dueDate: "Due Date",
        item: "Item",
        description: "Description",
        amountDue: "Amount Due",
        paid: "Paid",
        balance: "Balance",
        status: "Status",
        note: "Note or Special Comments",
        monthlyRent: "Monthly Rent",
        advanceRequired: "Advance Required",
        advancePaid: "Advance Paid",
        currentBill: "Current Bill",
        paidOnBill: "Paid On Bill",
        outstanding: "Outstanding",
        to: "to",
        billFor: "bill for",
      };

  return (
    <LetterheadPrintShell title={text.title} subtitle={`${text.subtitlePrefix} ${billLabel}`}>
      <div className="mt-6 flex flex-col gap-6 print:mt-10 print:flex-row print:items-start print:justify-between">
        <div className="w-full print:w-[60%]">
          <p className="text-[16px] font-bold">
            {text.customerName}: <span className="font-normal">{customerName}</span>
          </p>
          <p className="mt-2 text-[16px] font-bold">
            {text.apartmentUnit}: <span className="font-normal">{propertyLabel}</span>
          </p>
          <div className="mt-3 overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[320px] border-collapse text-[13px] print:min-w-0">
              <tbody>
                <tr>
                  <th className="w-[28%] border border-black px-2 py-2 text-left">{text.rentalNo}:</th>
                  <td className="border border-black px-2 py-2">{rentalLabel}</td>
                </tr>
                <tr>
                  <th className="border border-black px-2 py-2 text-left">{text.phoneNo}:</th>
                  <td className="border border-black px-2 py-2">{customer?.phone || rental.tenant_phone || "-"}</td>
                </tr>
                <tr>
                  <th className="border border-black px-2 py-2 text-left">{text.email}:</th>
                  <td className="border border-black px-2 py-2">{customer?.email || rental.tenant_email || "-"}</td>
                </tr>
                <tr>
                  <th className="border border-black px-2 py-2 text-left">{text.contractPeriod}:</th>
                  <td className="border border-black px-2 py-2">
                    {dateLabel(rental.contract_start)} {text.to} {dateLabel(rental.contract_end)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="w-full text-[14px] print:w-[32%]">
          <div className="space-y-3 border border-black bg-white/70 px-3 py-3">
            <p>
              <span className="font-bold">{text.receiptType}:</span> {text.rentalBill}
            </p>
            <p>
              <span className="font-bold">{text.paymentType}:</span> {paymentTypeLabel(payment.payment_type, isDari)}
            </p>
            <p>
              <span className="font-bold">{text.billStatus}:</span> {statusLabel(payment.status, isDari)}
            </p>
            <div className="mt-4 border-t border-black pt-3 text-[13px]">
              <p>
                <span className="font-bold">{text.date}:</span> {dateLabel(issueDate)}
              </p>
              <p className="mt-2">
                <span className="font-bold">{text.serialNo}:</span> {billLabel}
              </p>
              <p className="mt-2">
                <span className="font-bold">{text.dueDate}:</span> {dateLabel(payment.due_date)}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-8 overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[720px] border-collapse text-[13px] print:min-w-0">
          <thead>
            <tr>
              <th className="w-[6%] border border-black px-2 py-2 text-center">{text.item}</th>
              <th className="w-[32%] border border-black px-2 py-2 text-left">{text.description}</th>
              <th className="w-[14%] border border-black px-2 py-2 text-center">{text.dueDate}</th>
              <th className="w-[14%] border border-black px-2 py-2 text-center">{text.amountDue}</th>
              <th className="w-[14%] border border-black px-2 py-2 text-center">{text.paid}</th>
              <th className="w-[12%] border border-black px-2 py-2 text-center">{text.balance}</th>
              <th className="w-[8%] border border-black px-2 py-2 text-center">{text.status}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="border border-black px-2 py-2 text-center">1</td>
              <td className="border border-black px-2 py-2">
                {paymentTypeLabel(payment.payment_type, isDari)} {text.billFor} {propertyLabel}
                {payment.period_month ? ` (${payment.period_month})` : ""}
              </td>
              <td className="border border-black px-2 py-2 text-center">{dateLabel(payment.due_date)}</td>
              <td className="border border-black px-2 py-2 text-center">{money(payment.amount_due)}</td>
              <td className="border border-black px-2 py-2 text-center">{money(payment.amount_paid)}</td>
              <td className="border border-black px-2 py-2 text-center">{money(balance)}</td>
              <td className="border border-black px-2 py-2 text-center">{statusLabel(payment.status, isDari)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-6 overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[720px] border-collapse text-[13px] print:min-w-0">
          <tbody>
            <tr>
              <td rowSpan={6} className="w-[63%] border border-black align-top px-3 py-3">
                <div className="font-bold">{text.note}:</div>
                <div className="mt-2 leading-6">{note}</div>
              </td>
              <th className="w-[17%] border border-black px-2 py-2 text-center">{text.monthlyRent}</th>
              <td className="w-[20%] border border-black px-2 py-2 text-center">{money(rental.monthly_rent)}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.advanceRequired}</th>
              <td className="border border-black px-2 py-2 text-center">{money(rental.advance_required_amount)}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.advancePaid}</th>
              <td className="border border-black px-2 py-2 text-center">{money(rental.advance_paid_amount)}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.currentBill}</th>
              <td className="border border-black px-2 py-2 text-center">{money(payment.amount_due)}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.paidOnBill}</th>
              <td className="border border-black px-2 py-2 text-center">{money(payment.amount_paid)}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.outstanding}</th>
              <td className="border border-black px-2 py-2 text-center">{money(balance)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-12 flex flex-col gap-8 text-[12px] font-semibold sm:flex-row sm:justify-evenly print:flex-row print:justify-evenly">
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
    </LetterheadPrintShell>
  );
}
