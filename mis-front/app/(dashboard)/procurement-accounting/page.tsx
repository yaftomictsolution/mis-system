import { redirect } from "next/navigation";

export default function ProcurementAccountingPage() {
  redirect("/purchase-requests?queue=finance-payment");
}
