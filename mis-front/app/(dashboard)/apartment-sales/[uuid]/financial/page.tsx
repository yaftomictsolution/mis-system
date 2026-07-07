"use client";

import { useMemo } from "react";
import { useParams } from "next/navigation";
import ApartmentSaleFinancialScreen from "@/components/apartment-sales/ApartmentSaleFinancialScreen";

export default function ApartmentSaleFinancialPage() {
  const params = useParams<{ uuid?: string | string[] }>();
  const saleUuid = useMemo(() => {
    const raw = params?.uuid;
    if (Array.isArray(raw)) return String(raw[0] ?? "").trim();
    return String(raw ?? "").trim();
  }, [params?.uuid]);

  return <ApartmentSaleFinancialScreen saleUuid={saleUuid} />;
}
