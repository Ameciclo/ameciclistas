import { validateCPF } from "./idNumber";

/** Both the UI and backend must apply the same restriction to the reimbursement recipient. */
export function isCpfRefundRecipient(supplier: { id_number?: string; id?: string } | null | undefined) {
  return !!supplier && validateCPF(String(supplier.id_number || supplier.id || ""));
}
