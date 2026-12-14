"use client";

import { Badge } from "@/components/ui/Badge";
import type { Column } from "@/components/ui/DataTable";
import type { ApartmentStatus } from "@/components/apartments/apartment.types";
import { ApartmentRow } from "@/db/localDB";

const statusColor: Record<ApartmentStatus, "blue" | "purple" | "amber" | "emerald"> = {
  available: "emerald",
  reserved: "amber",
  handed_over: "blue",
  sold: "purple",
  rented: "blue",
  company_use: "amber",
};

const normalizeStatus = (status: string): ApartmentStatus => {
  const value = status.trim().toLowerCase();
  if (value === "reserved" || value === "handed_over" || value === "sold" || value === "rented" || value === "company_use") return value;
  return "available";
};

const statusLabel = (status: ApartmentStatus): string => {
  if (status === "company_use") return "company use";
  if (status === "handed_over") return "handed over";
  return status;
};

export function createApartmentColumns(tr: (text: string) => string): Column<ApartmentRow>[] {
  return [
  {
    key: "project_name",
    label: "Project",
    render: (item) => <span>{item.project_name || item.project_location || "-"}</span>,
  },
  {
    key: "township_name",
    label: "Township",
    render: (item) => <span>{item.township_name || item.township_code || "-"}</span>,
  },
  {
    key: "apartment_code",
    label: "Code",
    render: (item) => <span className="font-semibold">{item.apartment_code}</span>,
  },
  {
    key: "unit_number",
    label: "Building / Unit",
    render: (item) => (
      <span>
        {item.block_number ? `${item.block_number}-` : ""}
        {item.unit_number} / {tr(`Floor ${item.floor_number || "-"}`)}
      </span>
    ),
  },
  {
    key: "status",
    label: "Status",
    render: (item) => {
      const status = normalizeStatus(item.status);
      return <Badge color={statusColor[status]}>{statusLabel(status)}</Badge>;
    },
  },
  ];
}
