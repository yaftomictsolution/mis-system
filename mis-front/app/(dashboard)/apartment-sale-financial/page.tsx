"use client";

import { Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import ApartmentSaleFinancialScreen from "@/components/apartment-sales/ApartmentSaleFinancialScreen";

function ApartmentSaleFinancialQueryContent() {
  const searchParams = useSearchParams();
  const saleUuid = useMemo(() => String(searchParams.get("uuid") ?? "").trim(), [searchParams]);

  return <ApartmentSaleFinancialScreen saleUuid={saleUuid} />;
}

export default function ApartmentSaleFinancialQueryPage() {
  return (
    <Suspense fallback={null}>
      <ApartmentSaleFinancialQueryContent />
    </Suspense>
  );
}
