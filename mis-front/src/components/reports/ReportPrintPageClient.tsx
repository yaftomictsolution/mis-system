"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";

import ModuleReportPrintView from "@/components/reports/ModuleReportPrintView";
import { loadReportBundle } from "@/modules/reports/reports.repo";
import type { ReportBundle, ReportFilters, ReportKey } from "@/modules/reports/reports.types";
import { isReportKey } from "@/modules/reports/reports.types";
import { useLanguage } from "../../../app/context/LanguageContext";

type Props = {
  slugOverride?: string | null;
};

function readFilters(searchParams: URLSearchParams): ReportFilters {
  return {
    fromDate: searchParams.get("from") ?? "",
    toDate: searchParams.get("to") ?? "",
    search: searchParams.get("q") ?? "",
    accountUuid: searchParams.get("account") ?? "",
    accountLabel: searchParams.get("accountLabel") ?? "",
  };
}

export default function ReportPrintPageClient({ slugOverride = null }: Props) {
  const { t } = useLanguage();
  const searchParams = useSearchParams();
  const rawSlug = String(slugOverride ?? searchParams.get("slug") ?? "");
  const reportKey: ReportKey = isReportKey(rawSlug) ? rawSlug : "sales";
  const filters = useMemo(() => readFilters(searchParams), [searchParams]);
  const [bundle, setBundle] = useState<ReportBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function bootstrap() {
      setLoading(true);
      setError(null);

      try {
        const next = await loadReportBundle(reportKey, filters);
        if (!active) return;
        setBundle(next);
      } catch (loadError) {
        if (!active) return;
        setBundle(null);
        setError(loadError instanceof Error ? loadError.message : t("printViewError", "Print view could not be prepared"));
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void bootstrap();
    return () => {
      active = false;
    };
  }, [filters, reportKey, t]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm text-slate-600">
        {t("loadingReportPrint", "Loading report print view...")}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-6 text-center">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="text-lg font-semibold text-slate-900">{t("printViewError", "Print view could not be prepared")}</div>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
        </div>
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 px-6 text-center">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="text-lg font-semibold text-slate-900">{t("reportNotAvailableOffline", "Report not available offline")}</div>
          <p className="mt-2 text-sm text-slate-500">
            {t("openOnlineToRefresh", "Open this report page online once so the local report cache can refresh before printing.")}
          </p>
        </div>
      </div>
    );
  }

  return <ModuleReportPrintView bundle={bundle} />;
}
