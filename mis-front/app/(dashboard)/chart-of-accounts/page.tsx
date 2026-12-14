import { Suspense } from "react";
import AccountingWorkspace from "@/components/accounting/AccountingWorkspace";

export default function ChartOfAccountsPage() {
  return <Suspense><AccountingWorkspace mode="chart" /></Suspense>;
}
