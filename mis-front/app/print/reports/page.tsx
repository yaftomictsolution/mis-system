"use client";

import { Suspense } from "react";
import ReportPrintPageClient from "@/components/reports/ReportPrintPageClient";
import { useLanguage } from "../../context/LanguageContext";

function ReportPrintFallback() {
  const { t } = useLanguage();

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm text-slate-600">
      {t("loadingReportPrint", "Loading report print view...")}
    </div>
  );
}

export default function PrintReportsPage() {
  return (
    <Suspense fallback={<ReportPrintFallback />}>
      <ReportPrintPageClient />
    </Suspense>
  );
}
