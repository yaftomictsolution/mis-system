import type { TranslationTree } from "@/i18n/types";

export const printMessages: Record<"en" | "dari", TranslationTree> = {
  en: {
    printView: {
      generated: "Generated",
      reportSummary: "Report Summary",
      reportMetrics: "Report Metrics",
      report: "Report",
      period: "Period",
      mode: "Mode",
      offlineSnapshot: "Offline-first cached report snapshot",
      noSectionRows: "No section rows are available for the selected period.",
      preparedBy: "Prepared By",
      reviewedBy: "Reviewed By",
      authorizedSignature: "Authorized Signature",
      customerSignature: "Customer Signature",
      employeeSignature: "Employee Signature",
      financeSignature: "Finance Signature",
      warehouseSignature: "Warehouse Signature",
      loadingReportPrint: "Loading report print view...",
      printViewError: "Print view could not be prepared",
      reportNotAvailableOffline: "Report not available offline",
      openOnlineToRefresh:
        "Open this report page online once so the local report cache can refresh before printing.",
    },
  },
  dari: {
    printView: {
      generated: "تولید شده",
      reportSummary: "خلاصه راپور",
      reportMetrics: "شاخص‌های راپور",
      report: "راپور",
      period: "دوره",
      mode: "حالت",
      offlineSnapshot: "نسخه کش شده آفلاین‌اول راپور",
      noSectionRows: "برای دوره انتخاب شده هیچ ردیفی در این بخش موجود نیست.",
      preparedBy: "تهیه شده توسط",
      reviewedBy: "بررسی شده توسط",
      authorizedSignature: "امضای مجاز",
      customerSignature: "امضای مشتری",
      employeeSignature: "امضای کارمند",
      financeSignature: "امضای مالی",
      warehouseSignature: "امضای انبار",
      loadingReportPrint: "نمای چاپ راپور در حال بارگذاری است...",
      printViewError: "نمای چاپ آماده نشد",
      reportNotAvailableOffline: "راپور در حالت آفلاین موجود نیست",
      openOnlineToRefresh:
        "این صفحه راپور را یک بار به صورت آنلاین باز کنید تا کش محلی قبل از چاپ تازه شود.",
    },
  },
};
