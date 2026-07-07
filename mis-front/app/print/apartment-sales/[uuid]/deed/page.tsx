"use client";

import { useParams } from "next/navigation";
import ApartmentSaleDeedPrintScreen from "@/components/apartment-sales/ApartmentSaleDeedPrintScreen";

export default function ApartmentSaleDeedPrintPage() {
  const params = useParams<{ uuid: string }>();
  const uuid = String(params?.uuid ?? "");

  return <ApartmentSaleDeedPrintScreen uuid={uuid} />;
}
