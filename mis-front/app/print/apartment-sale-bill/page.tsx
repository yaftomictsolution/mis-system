"use client";

import { Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import ApartmentSaleSummaryPrintScreen from "@/components/apartment-sales/ApartmentSaleSummaryPrintScreen";

function ApartmentSaleBillPrintContent() {
  const searchParams = useSearchParams();
  const uuid = useMemo(() => String(searchParams.get("uuid") ?? "").trim(), [searchParams]);

  return <ApartmentSaleSummaryPrintScreen uuid={uuid} />;
}

export default function ApartmentSaleBillPrintPage() {
  return (
    <Suspense fallback={null}>
      <ApartmentSaleBillPrintContent />
    </Suspense>
  );
}
