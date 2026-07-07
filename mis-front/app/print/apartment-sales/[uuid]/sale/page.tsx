"use client";

import { useParams } from "next/navigation";
import ApartmentSaleSummaryPrintScreen from "@/components/apartment-sales/ApartmentSaleSummaryPrintScreen";

export default function ApartmentSaleSummaryPrintPage() {
  const params = useParams<{ uuid: string }>();
  const uuid = String(params?.uuid ?? "");

  return <ApartmentSaleSummaryPrintScreen uuid={uuid} />;
}
