import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name), module, module.exports,
  );
  return module.exports;
}
const idNumber = load("app/utils/idNumber.ts");
const refund = load("app/utils/refund.ts", { "./idNumber": idNumber });
const presentation = load("app/utils/workgroupPresentation.ts");
const organization = load("app/utils/organization.ts");
const cmsCatalog = load("app/utils/cmsCatalog.ts", { "./organization": organization, "./workgroupPresentation": presentation });
const person = { id: "person-key", id_number: "529.982.247-25", name: "Pessoa de teste" };
const company = { id: "company-key", id_number: "11.222.333/0001-81", name: "Empresa de teste" };
const categories = { PROJECT_COORDINATORS: "PROJECT_COORDINATORS", AMECICLO_COORDINATORS: "AMECICLO_COORDINATORS" };

test("refund recipients require a valid CPF, not CNPJ, repeated digits or missing documents", () => {
  assert.equal(refund.isCpfRefundRecipient(person), true);
  assert.equal(refund.isCpfRefundRecipient({ id_number: "52998224725" }), true);
  assert.equal(refund.isCpfRefundRecipient(company), false);
  assert.equal(refund.isCpfRefundRecipient({ id_number: "111.111.111-11" }), false);
  assert.equal(refund.isCpfRefundRecipient({ id_number: "529.982.247-26" }), false);
  assert.equal(refund.isCpfRefundRecipient({ id: "firebase-key" }), false);
  assert.equal(refund.isCpfRefundRecipient(undefined), false);
});

function paymentsFixture(allowed = true) {
  const saves = [];
  const { action } = load("app/handlers/actions/solicitar-pagamento.ts", {
    "~/api/firebaseConnection.server": {
      getSuppliers: async () => ({ person, company }),
      savePaymentRequest: async (request) => saves.push(request),
    },
    "~/utils/refund": refund,
    "~/utils/authMiddleware": { getUserPermissions: async () => ({ userPermissions: allowed ? ["PROJECT_COORDINATORS"] : ["ANY_USER"] }) },
    "~/utils/isAuthorized": { isAuth: (roles, role) => roles.includes(role) },
    "~/utils/types": { UserCategory: categories },
  });
  const item = (overrides = {}) => ({
    id: "test-item", projectId: "test-project", supplierId: company.id_number,
    isRefund: true, refundSupplierId: person.id_number, unitValue: "1000", totalValue: "1000",
    description: "Teste", quantity: 1, unitName: "unidade", ...overrides,
  });
  const call = async (items, postedSuppliers = []) => {
    const body = new FormData();
    body.set("telegramUsersInfo", JSON.stringify({ id: "test-user" }));
    body.set("paymentItems", JSON.stringify(items));
    body.set("projects", JSON.stringify([{ spreadsheet_id: "test-project" }]));
    body.set("suppliers", JSON.stringify(postedSuppliers));
    return action({ request: new Request("https://ameciclistas.test/solicitar-pagamento", { method: "POST", body }) });
  };
  return { saves, call, item };
}

test("refund to CNPJ is rejected before writing any payment in the batch", async () => {
  const f = paymentsFixture();
  const response = await f.call([f.item(), f.item({ refundSupplierId: company.id_number })]);
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Pagamento 2.*CPF válido/);
  assert.equal(f.saves.length, 0);
});

test("posting a forged supplier list cannot bypass canonical CPF validation", async () => {
  const f = paymentsFixture();
  const response = await f.call([f.item({ refundSupplierId: "11144477735" })], [
    { ...company, id_number: "11144477735" },
  ]);
  assert.equal(response.status, 400);
  assert.equal(f.saves.length, 0);
});

test("valid CPF refunds and ordinary CNPJ payments remain accepted", async () => {
  const f = paymentsFixture();
  const response = await f.call([f.item(), f.item({ isRefund: false, refundSupplierId: "" })]);
  assert.equal(response.status, 302);
  assert.match(response.headers.get("Location"), /count=2/);
  // In development, the existing action deliberately does not persist requests.
  if (process.env.NODE_ENV !== "development") {
    assert.equal(f.saves.length, 2);
    assert.equal(f.saves[0].refundSupplier, person);
    assert.equal(f.saves[1].supplier, company);
  }
});

test("payment action also enforces the existing coordinator permission", async () => {
  const f = paymentsFixture(false);
  assert.equal((await f.call([f.item()])).status, 403);
  assert.equal(f.saves.length, 0);
});

test("bank transfers use the canonical transfer project and budget while retaining refund validation", async () => {
  const f = paymentsFixture();
  const transfer = f.item({ transactionType: "Movimentação bancária", projectId: "forged", budgetItem: "forged" });
  assert.equal((await f.call([transfer])).status, 302);
  if (process.env.NODE_ENV !== "development") {
    assert.deepEqual(f.saves[0].project, { name: "Movimentação bancária", spreadsheet_id: "Movimentação bancária" });
    assert.equal(f.saves[0].budgetItem, "Movimentação bancária");
  }
  assert.equal((await f.call([f.item({ ...transfer, refundSupplierId: company.id_number })])).status, 400);
});

function workgroupFixture(allowed = true) {
  const updates = [];
  const { action } = load("app/routes/grupos-de-trabalho_.gestao.tsx", {
    "~/utils/types": { UserCategory: categories },
    "~/utils/isAuthorized": { isAuth: () => allowed },
    "~/utils/authMiddleware": {
      getUserPermissions: async () => ({ userPermissions: [] }), requireAuth: () => (loader) => loader,
    },
    "~/api/firebaseConnection.server": {
      getWorkgroups: async () => [{ firebaseKey: "Pesquisa", name: "Pesquisa" }],
      updateWorkgroupMeta: async (...args) => updates.push(args),
    },
    "~/components/Forms/Buttons": {}, "~/components/Forms/FormTitle": {},
    "~/utils/workgroupPresentation": presentation,
    "~/api/organization.server": {},
    "~/api/cms.server": { getStrapiCatalog: async () => ({ workgroups: [{ documentId: "cms-research", name: "Pesquisa" }], projects: [] }) },
    "~/api/organizationAuth.server": { getOrganizationEditor: async () => allowed ? { userId: "test-editor" } : null },
    "~/components/OrganizationFilter": {},
    "~/utils/organization": organization,
    "~/utils/cmsCatalog": cmsCatalog,
  });
  const call = async (key, extra = {}) => {
    const body = new FormData();
    body.set("action", "atualizar_meta");
    body.set("workgroupKey", key);
    body.set("folderId", "research-folder");
    body.set("labels", "oculto, financeiro");
    for (const [field, value] of Object.entries(extra)) body.set(field, value);
    return action({ request: new Request("https://ameciclistas.test/grupos-de-trabalho/gestao", { method: "POST", body }) });
  };
  return { call, updates };
}

test("workgroup settings update only the selected existing group and preserve the metadata contract", async () => {
  const f = workgroupFixture();
  assert.equal((await f.call("Pesquisa")).status, 302);
  assert.equal(f.updates.length, 1);
  assert.equal(f.updates[0][0], "Pesquisa");
  assert.equal(f.updates[0][1].folderId, "research-folder");
  assert.deepEqual(f.updates[0][1].labels, { oculto: true, financeiro: true });
  assert.equal((await f.call("unknown")).status, 404);
  assert.equal((await f.call("Pesquisa/other")).status, 404);
  assert.equal(f.updates.length, 1);
});

test("workgroup settings still require Ameciclo coordination", async () => {
  const f = workgroupFixture(false);
  assert.equal((await f.call("Pesquisa")).status, 403);
  assert.equal(f.updates.length, 0);
});

test("GT emojis support suggestions, saved overrides and a single composed emoji", () => {
  const group = { name: "Pesquisa" };
  assert.equal(presentation.suggestWorkgroupEmoji(group), "🔬");
  assert.equal(presentation.getWorkgroupEmoji({ ...group, emoji: "🚲" }), "🚲");
  assert.equal(presentation.suggestWorkgroupEmoji({ name: "Coordenação" }), "🧭");
  assert.equal(presentation.suggestWorkgroupEmoji({ name: "DEVTEST" }), "🧪");
  for (const emoji of ["🧭", "🏛️", "👩🏽‍💻", "🇧🇷", "1️⃣"]) {
    assert.equal(presentation.isWorkgroupEmoji(emoji), true, emoji);
  }
  for (const value of ["", "abc", "1", "📄 texto", "🚲🚲"]) {
    assert.equal(presentation.isWorkgroupEmoji(value), false, value);
  }
});

test("GT action persists the emoji but ignores attempts to change Telegram image/description", async () => {
  const f = workgroupFixture();
  const response = await f.call("Pesquisa", { emoji: "🚲", description: "injected", iconUrl: "https://example.test/injected" });
  assert.equal(response.status, 302);
  assert.equal(f.updates[0][1].emoji, "🚲");
  assert.equal(Object.hasOwn(f.updates[0][1], "description"), false);
  assert.equal(Object.hasOwn(f.updates[0][1], "iconUrl"), false);
  assert.equal((await f.call("Pesquisa", { emoji: "🚲🚲" })).status, 400);
  assert.equal(f.updates.length, 1);
});

test("GT images are served via the app proxy without serializing the bot file token", () => {
  const path = presentation.getWorkgroupIconPath({ firebaseKey: "Formação", iconUrl: "https://api.telegram.org/file/botSECRET/photo.jpg" });
  assert.equal(path, "/api/tg-icon?group=Forma%C3%A7%C3%A3o");
  assert.equal(path.includes("SECRET"), false);
});

test("GT settings validate and persist only organizational metadata and the canonical CMS pointer", async () => {
  const f = workgroupFixture();
  assert.equal((await f.call("Pesquisa", { organizationSection: "incidir", strapiWorkgroupId: "cms-research" })).status, 302);
  assert.equal(f.updates[0][1].organizationSection, "incidir");
  assert.equal(f.updates[0][1].strapiWorkgroupId, "cms-research");
  assert.equal((await f.call("Pesquisa", { organizationSection: "arbitrary" })).status, 400);
  assert.equal((await f.call("Pesquisa", { strapiWorkgroupId: "missing" })).status, 400);
  assert.equal(f.updates.length, 1);
  assert.equal((await f.call("Pesquisa", { strapiWorkgroupId: "" })).status, 302);
  assert.equal(f.updates[1][1].strapiWorkgroupId, null);
});
