"use client";

import type { EmployeeRow, MaterialRequestRow, ProjectRow, StockMovementRow, WarehouseRow } from "@/db/localDB";
import LetterheadPrintShell from "@/components/print/LetterheadPrintShell";
import { useLanguage } from "../../../app/context/LanguageContext";

type Props = {
  anchor: StockMovementRow;
  movements: StockMovementRow[];
  request: MaterialRequestRow | null;
  warehouse: WarehouseRow | null;
  employee: EmployeeRow | null;
  project: ProjectRow | null;
};

function qty(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(Number(value || 0));
}

function dateLabel(value?: number | null): string {
  if (!value || !Number.isFinite(value)) return "-";
  return new Date(value).toLocaleDateString();
}

function titleForMovement(anchor: StockMovementRow): string {
  if (anchor.reference_type === "request_issue" || anchor.movement_type === "OUT") return "Material Issue Record";
  if (anchor.movement_type === "IN" || anchor.movement_type === "TRANSFER_IN") return "Material Receipt Record";
  if (anchor.movement_type === "RETURN") return "Material Return Record";
  return "Stock Movement Record";
}

function employeeName(employee: EmployeeRow | null, fallback?: string | null): string {
  if (fallback) return fallback;
  if (!employee) return "-";
  return [employee.first_name, employee.last_name].filter(Boolean).join(" ").trim() || employee.email || "-";
}

function warehouseLabel(
  movement: StockMovementRow,
  anchor: StockMovementRow,
  warehouse: WarehouseRow | null,
): string {
  return movement.warehouse_name || anchor.warehouse_name || warehouse?.name || "-";
}

function projectLabel(
  movement: StockMovementRow,
  request: MaterialRequestRow | null,
  project: ProjectRow | null,
): string {
  return movement.project_name || request?.project_name || project?.name || "No project";
}

export default function StockMovementRecordPrintView({
  anchor,
  movements,
  request,
  warehouse,
  employee,
  project,
}: Props) {
  const { isDari, t } = useLanguage();
  const heading = titleForMovement(anchor);
  const referenceNo = anchor.reference_no || request?.issue_receipt_no || request?.request_no || anchor.uuid;
  const requester = employeeName(employee, anchor.employee_name || request?.requested_by_employee_name);
  const issueDate = anchor.movement_date ?? request?.issued_at ?? request?.requested_at ?? anchor.updated_at;
  const movementRows = movements.length > 0 ? movements : [anchor];
  const totalQty = movementRows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const note =
    anchor.notes ||
    request?.notes ||
    `This receipt summarizes the cached stock movement history for reference ${referenceNo}.`;
  const text = isDari
    ? {
        title: "ثبت حرکت موجودی",
        subtitlePrefix: "ثبت",
        warehouseName: "نام انبار",
        projectRequester: "پروژه / درخواست کننده",
        referenceType: "نوع مرجع",
        movementType: "نوع حرکت",
        approvedBy: "تایید شده توسط",
        issuedBy: "تحویل شده توسط",
        receiptType: "نوع رسید",
        inventoryMovementRecord: "ثبت حرکت موجودی",
        lines: "تعداد سطرها",
        totalQuantity: "مجموع مقدار",
        date: "تاریخ",
        serialNo: "شماره",
        item: "مورد",
        material: "مواد",
        warehouse: "انبار",
        project: "پروژه",
        quantity: "مقدار",
        type: "نوع",
        note: "یادداشت یا توضیحات ویژه",
        reference: "مرجع",
        requester: "درخواست کننده",
        totalQty: "مجموع مقدار",
      }
    : {
        title: heading,
        subtitlePrefix: "Record",
        warehouseName: "Warehouse Name",
        projectRequester: "Project / Requester",
        referenceType: "Reference Type",
        movementType: "Movement Type",
        approvedBy: "Approved By",
        issuedBy: "Issued By",
        receiptType: "Receipt Type",
        inventoryMovementRecord: "Inventory Movement Record",
        lines: "Lines",
        totalQuantity: "Total Quantity",
        date: "Date",
        serialNo: "S.No",
        item: "Item",
        material: "Material",
        warehouse: "Warehouse",
        project: "Project",
        quantity: "Quantity",
        type: "Type",
        note: "Note or Special Comments",
        reference: "Reference",
        requester: "Requester",
        totalQty: "Total Qty",
      };

  return (
    <LetterheadPrintShell title={text.title} subtitle={`${text.subtitlePrefix} ${referenceNo}`}>
      <div className="mt-10 flex items-start justify-between gap-6">
        <div className="w-[60%]">
          <p className="text-[16px] font-bold">
            {text.warehouseName}: <span className="font-normal">{anchor.warehouse_name || warehouse?.name || "-"}</span>
          </p>
          <p className="mt-2 text-[16px] font-bold">
            {text.projectRequester}:{" "}
            <span className="font-normal">
              {request?.project_name || project?.name || "No project"} / {requester}
            </span>
          </p>
          <div className="mt-3">
            <table className="w-full border-collapse text-[13px]">
              <tbody>
                <tr>
                  <th className="w-[28%] border border-black px-2 py-2 text-left">{text.referenceType}:</th>
                  <td className="border border-black px-2 py-2">{anchor.reference_type || "-"}</td>
                </tr>
                <tr>
                  <th className="w-[28%] border border-black px-2 py-2 text-left">{text.movementType}:</th>
                  <td className="border border-black px-2 py-2">{anchor.movement_type || "-"}</td>
                </tr>
                <tr>
                  <th className="w-[28%] border border-black px-2 py-2 text-left">{text.approvedBy}:</th>
                  <td className="border border-black px-2 py-2">
                    {anchor.approved_by_user_name || request?.approved_by_user_name || "-"}
                  </td>
                </tr>
                <tr>
                  <th className="w-[28%] border border-black px-2 py-2 text-left">{text.issuedBy}:</th>
                  <td className="border border-black px-2 py-2">
                    {anchor.issued_by_user_name || request?.issued_by_user_name || "-"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div className="w-[32%] text-[14px]">
          <div className="space-y-3 border border-black bg-white/70 px-3 py-3">
            <p>
              <span className="font-bold">{text.receiptType}:</span> {text.inventoryMovementRecord}
            </p>
            <p>
              <span className="font-bold">{text.lines}:</span> {movementRows.length}
            </p>
            <p>
              <span className="font-bold">{text.totalQuantity}:</span> {qty(totalQty)}
            </p>
            <div className="mt-4 border-t border-black pt-3 text-[13px]">
              <p>
                <span className="font-bold">{text.date}:</span> {dateLabel(issueDate)}
              </p>
              <p className="mt-2">
                <span className="font-bold">{text.serialNo}:</span> {referenceNo}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="mt-8">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              <th className="w-[6%] border border-black px-2 py-2 text-center">{text.item}</th>
              <th className="w-[26%] border border-black px-2 py-2 text-left">{text.material}</th>
              <th className="w-[13%] border border-black px-2 py-2 text-center">{text.date}</th>
              <th className="w-[18%] border border-black px-2 py-2 text-center">{text.warehouse}</th>
              <th className="w-[18%] border border-black px-2 py-2 text-center">{text.project}</th>
              <th className="w-[11%] border border-black px-2 py-2 text-center">{text.quantity}</th>
              <th className="w-[8%] border border-black px-2 py-2 text-center">{text.type}</th>
            </tr>
          </thead>
          <tbody>
            {movementRows.map((movement, index) => (
              <tr key={movement.uuid}>
                <td className="border border-black px-2 py-2 text-center">{index + 1}</td>
                <td className="border border-black px-2 py-2">
                  <div className="font-medium">{movement.material_name || "-"}</div>
                  {movement.material_unit ? (
                    <div className="text-[11px] text-slate-600">{movement.material_unit}</div>
                  ) : null}
                </td>
                <td className="border border-black px-2 py-2 text-center">{dateLabel(movement.movement_date)}</td>
                <td className="border border-black px-2 py-2 text-center">{warehouseLabel(movement, anchor, warehouse)}</td>
                <td className="border border-black px-2 py-2 text-center">{projectLabel(movement, request, project)}</td>
                <td className="border border-black px-2 py-2 text-center">
                  {qty(movement.quantity)} {movement.material_unit || ""}
                </td>
                <td className="border border-black px-2 py-2 text-center">{movement.movement_type || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-6">
        <table className="w-full border-collapse text-[13px]">
          <tbody>
            <tr>
              <td rowSpan={5} className="w-[63%] border border-black align-top px-3 py-3">
                <div className="font-bold">{text.note}:</div>
                <div className="mt-2 leading-6">{note}</div>
              </td>
              <th className="w-[17%] border border-black px-2 py-2 text-center">{text.reference}</th>
              <td className="w-[20%] border border-black px-2 py-2 text-center">{referenceNo}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.requester}</th>
              <td className="border border-black px-2 py-2 text-center">{requester}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.warehouse}</th>
              <td className="border border-black px-2 py-2 text-center">{anchor.warehouse_name || warehouse?.name || "-"}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.project}</th>
              <td className="border border-black px-2 py-2 text-center">{request?.project_name || project?.name || "-"}</td>
            </tr>
            <tr>
              <th className="border border-black px-2 py-2 text-center">{text.totalQty}</th>
              <td className="border border-black px-2 py-2 text-center">{qty(totalQty)}</td>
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
          <p className="mt-3">{t("warehouseSignature", "Warehouse Signature")}</p>
        </div>
        <div className="min-w-[45mm] text-center">
          <div className="border-b border-black pb-6" />
          <p className="mt-3">{t("authorizedSignature", "Authorized Signature")}</p>
        </div>
      </div>
    </LetterheadPrintShell>
  );
}
