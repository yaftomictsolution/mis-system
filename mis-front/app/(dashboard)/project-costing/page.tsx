import AccountingWorkspace from "@/components/accounting/AccountingWorkspace";
import { Suspense } from "react";

export default function ProjectCostingPage() {
  return <Suspense><AccountingWorkspace mode="costing" /></Suspense>;
}
