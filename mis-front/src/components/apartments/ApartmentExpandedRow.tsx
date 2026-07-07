"use client";

import type { ApartmentRow } from "@/db/localDB";
import { Badge } from "@/components/ui/Badge";
import { buildQrAccessPath } from "@/lib/secureQr";
import { useLanguage } from "../../../app/context/LanguageContext";

type Props = {
  row: ApartmentRow;
  onViewQr?: (row: ApartmentRow) => void;
};

const statusColor: Record<string, "blue" | "purple" | "amber" | "emerald"> = {
  available: "emerald",
  reserved: "amber",
  handed_over: "blue",
  sold: "purple",
  rented: "blue",
  company_use: "amber",
};

function normalizeStatus(status: string): string {
  const value = String(status ?? "").trim().toLowerCase();
  if (value === "company_use") return "company use";
  if (value === "handed_over") return "handed over";
  return value || "available";
}

function normalizeUsage(usage: string): string {
  return String(usage ?? "").trim().toLowerCase() === "commercial" ? "commercial" : "residential";
}

function valueOrDash(value: string | number | null | undefined): string {
  const text = String(value ?? "").trim();
  return text ? text : "-";
}

export default function ApartmentExpandedRow({ row, onViewQr }: Props) {
  const { tr } = useLanguage();
  const normalizedStatus = normalizeStatus(row.status);
  const normalizedUsage = normalizeUsage(row.usage_type);
  const qrToken = String(row.qr_access_token ?? "").trim();
  const qrStatus = String(row.qr_access_status ?? "").trim() || "Not ready";

  return (
    <div className="rounded-xl border border-slate-200 bg-white/80 p-4 dark:border-[#2a2a3e] dark:bg-[#12121a]">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#2a2a3e] dark:bg-[#0f111a]">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{tr("Apartment Details")}</div>
          <p className="mt-1 text-sm font-medium text-slate-800 dark:text-slate-100">{row.apartment_code}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Project")}: {valueOrDash(row.project_name)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Township")}: {valueOrDash(row.township_name || row.township_code)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Building")}: {valueOrDash(row.block_number)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Unit")}: {valueOrDash(row.unit_number)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Floor")}: {valueOrDash(row.floor_number)}</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#2a2a3e] dark:bg-[#0f111a]">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{tr("Layout & Size")}</div>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{tr("Bedrooms")}: {row.bedrooms ?? 0}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Halls")}: {row.halls ?? 0}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Bathrooms")}: {row.bathrooms ?? 0}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Kitchens")}: {row.kitchens ?? 0}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Area")}: {valueOrDash(row.area_sqm)} {tr("sqm")}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Balcony")}: {tr(row.balcony ? "Yes" : "No")}</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#2a2a3e] dark:bg-[#0f111a]">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{tr("Property Info")}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge color={normalizedUsage === "residential" ? "blue" : "purple"}>{normalizedUsage}</Badge>
            <Badge color={statusColor[normalizedStatus.replaceAll(" ", "_")] ?? "emerald"}>{normalizedStatus}</Badge>
          </div>
          <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">{tr("Shape")}: {valueOrDash(row.apartment_shape)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Corridor")}: {valueOrDash(row.corridor)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("Price")}: {
            typeof row.total_price === "number" && Number.isFinite(row.total_price) ? `$${row.total_price.toFixed(2)}` : "-"
          }</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("QR Status")}: {tr(qrStatus)}</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#2a2a3e] dark:bg-[#0f111a]">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{tr("QR & Boundaries")}</div>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{tr("North Boundary")}: {valueOrDash(row.north_boundary)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("South Boundary")}: {valueOrDash(row.south_boundary)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("East Boundary")}: {valueOrDash(row.east_boundary)}</p>
          <p className="text-sm text-slate-700 dark:text-slate-200">{tr("West Boundary")}: {valueOrDash(row.west_boundary)}</p>

          {qrToken ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onViewQr?.(row)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-[#2a2a3e] dark:text-slate-200 dark:hover:bg-[#1a1a2e]"
              >
                {tr("View QR")}
              </button>
              <button
                type="button"
                onClick={() => window.open(buildQrAccessPath(qrToken), "_blank", "noopener,noreferrer")}
                className="rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 dark:border-blue-500/30 dark:text-blue-300 dark:hover:bg-blue-500/10"
              >
                {tr("Open Secure Page")}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {String(row.additional_info ?? "").trim() ? (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-[#2a2a3e] dark:bg-[#0f111a]">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{tr("Additional Info")}</div>
          <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{row.additional_info}</p>
        </div>
      ) : null}
    </div>
  );
}
