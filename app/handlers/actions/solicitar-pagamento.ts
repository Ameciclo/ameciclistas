// handlers/actions/solicitar-pagamento.ts
import { redirect, ActionFunction, json } from "@remix-run/node";
import { getSuppliers, savePaymentRequest } from "~/api/firebaseConnection.server";
import { isCpfRefundRecipient } from "~/utils/refund";
import { getUserPermissions } from "~/utils/authMiddleware";
import { isAuth } from "~/utils/isAuthorized";
import { UserCategory, type Supplier } from "~/utils/types";

interface PaymentItem {
  id: string;
  transactionType: string;
  paymentDate: string;
  projectId: string;
  budgetItem: string;
  supplierId: string;
  supplierInput: string;
  paymentMethod: string;
  isRefund: boolean;
  refundSupplierId: string;
  refundSupplierInput: string;
  description: string;
  quantity: number;
  unitName: string;
  unitValue: string;
  totalValue: string;
}

class PaymentValidationError extends Error {}

const createPaymentRequests = (formData: FormData, suppliers: Supplier[]) => {
  const from = JSON.parse(formData.get("telegramUsersInfo") as string);
  const paymentItems: PaymentItem[] = JSON.parse(formData.get("paymentItems") as string);
  const projects = JSON.parse(formData.get("projects") as string);
  if (!Array.isArray(paymentItems) || paymentItems.length === 0) {
    throw new PaymentValidationError("Informe pelo menos um pagamento.");
  }

  // Validate the whole batch before saving anything. Never trust supplier documents posted by the browser.
  return paymentItems.map((item, index) => {
    const isInternalTransfer = item.transactionType === 'Movimentação bancária';
    const project = isInternalTransfer
      ? { name: 'Movimentação bancária', spreadsheet_id: 'Movimentação bancária' }
      : projects.find((p: any) => p.spreadsheet_id === item.projectId);
    const supplier = suppliers.find((s: any) => (s.id_number || s.id) === item.supplierId);
    if (!supplier) {
      throw new PaymentValidationError(`Pagamento ${index + 1}: fornecedor não encontrado. Atualize a página e selecione novamente.`);
    }
    const refundSupplier = item.isRefund 
      ? suppliers.find((s: any) => (s.id_number || s.id) === item.refundSupplierId)
      : null;
    if (item.isRefund && !isCpfRefundRecipient(refundSupplier)) {
      throw new PaymentValidationError(
        `Pagamento ${index + 1}: reembolso permitido somente para pessoa com CPF válido. CNPJ não é aceito.`
      );
    }

    const unitValueFormatted = (parseFloat(item.unitValue || '0') / 100).toFixed(2).replace('.', ',');
    const totalValueFormatted = `R$ ${(parseFloat(item.totalValue || '0') / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const description = `${item.description} (${item.quantity} ${item.unitName}${item.quantity > 1 ? 's' : ''} × R$ ${unitValueFormatted})`;

    return {
      from,
      paymentDate: item.paymentDate,
      transactionType: item.transactionType,
      project,
      budgetItem: isInternalTransfer ? 'Movimentação bancária' : item.budgetItem,
      supplier,
      paymentMethod: item.paymentMethod,
      isRefund: item.isRefund,
      refundSupplier: refundSupplier || "",
      description,
      value: totalValueFormatted,
      from_chat_id: 0,
      group_message_id: 0,
      invoice_url: "",
    };
  });
};

export const action: ActionFunction = async ({ request }) => {
  const { userPermissions } = await getUserPermissions(request);
  if (!isAuth(userPermissions, UserCategory.PROJECT_COORDINATORS)) {
    return json({ error: "Sem permissão" }, { status: 403 });
  }
  const formData = await request.formData();
  try {
    const suppliers: Supplier[] = Object.values(await getSuppliers());
    const paymentRequests = createPaymentRequests(formData, suppliers);
    console.log(`Processando ${paymentRequests.length} solicitações:`, paymentRequests);
    
    // Em desenvolvimento, apenas mostra no console
    if (process.env.NODE_ENV === 'development') {
      console.log('🚧 MODO DESENVOLVIMENTO - Não enviando para Firebase');
      console.log('📋 Solicitações que seriam enviadas:');
      paymentRequests.forEach((request, i) => {
        console.log(`\n📄 Solicitação ${i + 1}:`, JSON.stringify(request, null, 2));
      });
    } else {
      // Salva todas as solicitações uma a uma
      for (let i = 0; i < paymentRequests.length; i++) {
        console.log(`Salvando solicitação ${i + 1} de ${paymentRequests.length}`);
        await savePaymentRequest(paymentRequests[i]);
        console.log(`Solicitação ${i + 1} salva com sucesso`);
      }
    }
    
    return redirect(`/sucesso/solicitar-pagamento?count=${paymentRequests.length}`);
  } catch (error: any) {
    return json({ error: error.message }, {
      status: error instanceof PaymentValidationError || error instanceof SyntaxError ? 400 : 500,
    });
  }
};
