"use client";

import { useParams } from "next/navigation";
import ReportPrintPageClient from "@/components/reports/ReportPrintPageClient";

export default function PrintReportPage() {
  const params = useParams<{ slug: string }>();
  return <ReportPrintPageClient slugOverride={String(params?.slug ?? "")} />;
}
