import ModuleReportPage from "@/components/reports/ModuleReportPage";
import { isReportKey } from "@/modules/reports/reports.types";

const REPORT_SLUGS = [
  "apartments",
  "customers",
  "sales",
  "installments",
  "documents",
  "crm",
  "employees",
  "payroll",
  "accounts",
  "projects",
  "project-contracts",
  "inventory",
  "material-requests",
  "purchase-requests",
  "asset-requests",
  "rentals",
  "rental-payments",
] as const;

export function generateStaticParams() {
  return REPORT_SLUGS.map((slug) => ({ slug }));
}

export const dynamicParams = false;

type Props = {
  params: Promise<{ slug: string }>;
};

export default async function ReportDetailPage({ params }: Props) {
  const { slug } = await params;
  const key = isReportKey(slug) ? slug : "sales";
  return <ModuleReportPage reportKey={key} />;
}
