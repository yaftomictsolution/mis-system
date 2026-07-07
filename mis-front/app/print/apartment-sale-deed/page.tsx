"use client";

import { Suspense, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import ApartmentSaleDeedPrintScreen from "@/components/apartment-sales/ApartmentSaleDeedPrintScreen";

function ApartmentSaleDeedQueryPrintContent() {
  const searchParams = useSearchParams();
  const uuid = useMemo(() => String(searchParams.get("uuid") ?? "").trim(), [searchParams]);

  return <ApartmentSaleDeedPrintScreen uuid={uuid} />;
}

export default function ApartmentSaleDeedQueryPrintPage() {
  return (
    <Suspense fallback={null}>
      <ApartmentSaleDeedQueryPrintContent />
    </Suspense>
  );
}
