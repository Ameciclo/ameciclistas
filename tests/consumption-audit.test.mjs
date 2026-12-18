// Characterization tests: these deliberately reproduce CURRENT defects, not corrected behavior.
// All dependencies are injected; no real Firebase, Telegram or financial writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name), module, module.exports,
  );
  return module.exports;
}
const types = load("app/utils/types.ts");
const commonMocks = {
  "~/utils/types": types,
  "~/utils/useAuth": {},
  "~/utils/isAuthorized": { isAuth: () => false },
  "~/utils/authMiddleware": { getUserPermissions: async () => ({ userPermissions: ["ANY_USER"] }) },
  "~/utils/users": {}, "~/utils/telegramInit": {}, "~/utils/useDevUser": {},
  "~/utils/devTelegram": {}, "~/utils/format": {},
};

function routeFixture() {
  const sales = [], donations = [];
  let productReads = 0;
  const route = load("app/routes/recursos-independentes.registrar-consumo.tsx", {
    ...commonMocks,
    "~/api/firebaseConnection.server": {
      getProducts: async () => { productReads++; return {}; },
      saveSale: async (sale) => { sales.push(sale); },
      saveDonation: async (donation) => { donations.push(donation); },
    },
  });
  const call = async (fields) => {
    const body = new FormData();
    for (const [key, value] of Object.entries(fields)) body.set(key, String(value));
    return route.action({ request: new Request("https://local.test/recursos-independentes/registrar-consumo", { method: "POST", body }) });
  };
  return { sales, donations, call, reads: () => productReads };
}

test("[AUDIT] unauthenticated consumption accepts forged identity, quantity and price without reading the product", async () => {
  const f = routeFixture();
  const response = await f.call({
    actionType: "consumo", userId: 1234, userName: "Outra pessoa", productId: "nonexistent",
    productName: "Inventado", quantity: -2, unitPrice: -100, totalValue: -200,
    isForOther: true, registeredById: 5678, registeredByName: "Coordenação forjada",
  });
  assert.equal(response.status, 302);
  assert.equal(f.sales[0].userId, 1234);
  assert.equal(f.sales[0].registeredBy, 5678);
  assert.equal(f.sales[0].quantity, -2);
  assert.equal(f.sales[0].totalValue, -200);
  assert.equal(f.reads(), 0);
});

test("[AUDIT] a negative donation is accepted without a server-side permission check", async () => {
  const f = routeFixture();
  assert.equal((await f.call({ actionType: "donation", userId: 1234, userName: "Teste", value: -50 })).status, 302);
  assert.equal(f.donations[0].value, -50);
});

test("[AUDIT] unknown action types fall through to consumption instead of being rejected", async () => {
  const f = routeFixture();
  assert.equal((await f.call({ actionType: "unknown", userId: 1, productId: "fake", quantity: 1, unitPrice: 0, totalValue: 0 })).status, 302);
  assert.equal(f.sales.length, 1);
});

test("[AUDIT] consumption-related loaders serialize all users, sales and donations without request authentication", async () => {
  const data = {
    getSales: async () => ({ otherSale: { userId: 999, totalValue: 100 } }),
    getDonations: async () => ({ otherDonation: { userId: 999, value: 100 } }),
    getUsersFirebase: async () => ({ 999: { email: "private@example.test" } }),
    getProducts: async () => ({}),
  };
  for (const name of ["meus-consumos", "historico", "gerenciar"]) {
    const { loader } = load(`app/routes/recursos-independentes.${name}.tsx`, {
      ...commonMocks, "~/api/firebaseConnection.server": data,
    });
    const response = await loader({ request: new Request(`https://local.test/recursos-independentes/${name}`) });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.users[999].email, "private@example.test");
    assert.equal(result.sales.otherSale.totalValue, 100);
  }
});

function databaseFixture({ stock = 5, failSaleWrite = false, sale, failFirstRemoval = false } = {}) {
  const data = {
    resources: {
      products: { product: { id: "product", stock, variants: [{ id: "small", stock: 2 }] } },
      sales: sale ? { existing: sale } : {},
    },
  };
  let counter = 0, removalFailed = false;
  const parts = (path) => path.split("/").filter(Boolean);
  const read = (path) => parts(path).reduce((node, key) => node?.[key], data);
  function write(path, value) {
    const keys = parts(path);
    let node = data;
    for (const key of keys.slice(0, -1)) node = node[key] ||= {};
    if (value === undefined) delete node[keys.at(-1)];
    else node[keys.at(-1)] = structuredClone(value);
  }
  const db = {
    ref(path) { return {
      push: () => ({ key: `new-${++counter}` }),
      child: (key) => db.ref(`${path}/${key}`),
      once: (_event, callback) => {
        const captured = structuredClone(read(path) ?? null);
        const snapshot = { val: () => structuredClone(captured) };
        if (callback) queueMicrotask(() => callback(snapshot));
        return Promise.resolve(snapshot);
      },
      set: async (value) => write(path, value),
      update: async (value) => {
        if (failSaleWrite && path.startsWith("resources/sales/")) throw new Error("simulated sale write failure");
        write(path, { ...read(path), ...value });
      },
      remove: async () => {
        if (failFirstRemoval && !removalFailed) { removalFailed = true; throw new Error("simulated removal failure"); }
        write(path, undefined);
      },
    }; },
  };
  const services = load("app/api/firebaseConnection.server.js", {
    "./firebaseAdmin.server": { __esModule: true, default: db },
  });
  return { services, data };
}

test("[AUDIT] stock is clamped at zero but an oversold purchase is still persisted", async () => {
  const f = databaseFixture({ stock: 1 });
  await f.services.saveSale({ productId: "product", quantity: 100, totalValue: 1 });
  assert.equal(f.data.resources.products.product.stock, 0);
  assert.equal(f.data.resources.sales["new-1"].quantity, 100);
});

test("[AUDIT] negative purchase quantity increases inventory", async () => {
  const f = databaseFixture();
  await f.services.saveSale({ productId: "product", quantity: -2, totalValue: -20 });
  assert.equal(f.data.resources.products.product.stock, 7);
});

test("[AUDIT] two concurrent purchases can consume the same final stock unit", async () => {
  const f = databaseFixture({ stock: 1 });
  await Promise.all([
    f.services.saveSale({ productId: "product", quantity: 1 }),
    f.services.saveSale({ productId: "product", quantity: 1 }),
  ]);
  assert.equal(Object.keys(f.data.resources.sales).length, 2);
  assert.equal(f.data.resources.products.product.stock, 0);
});

test("[AUDIT] a failed sale write leaves stock already decremented", async () => {
  const f = databaseFixture({ failSaleWrite: true });
  await assert.rejects(() => f.services.saveSale({ productId: "product", quantity: 1 }));
  assert.equal(f.data.resources.products.product.stock, 4);
  assert.deepEqual(f.data.resources.sales, {});
});

test("[AUDIT] retrying cancellation after removal failure can return inventory twice", async () => {
  const f = databaseFixture({
    stock: 3, failFirstRemoval: true,
    sale: { productId: "product", quantity: 2, status: "PENDING" },
  });
  await assert.rejects(() => f.services.updateSaleStatus("existing", "CANCELLED"));
  await f.services.updateSaleStatus("existing", "CANCELLED");
  assert.equal(f.data.resources.products.product.stock, 7);
  assert.equal(f.data.resources.sales.existing, undefined);
});

test("[AUDIT] variant consumption does not update parent inventory", async () => {
  const f = databaseFixture({ stock: 10 });
  await f.services.saveSale({ productId: "product", variantId: "small", quantity: 1 });
  assert.equal(f.data.resources.products.product.variants[0].stock, 1);
  assert.equal(f.data.resources.products.product.stock, 10);
});

test("[AUDIT] changing status can create a phantom sale and erase a confirmed one", async () => {
  const f = databaseFixture({ sale: { productId: "product", quantity: 1, status: "CONFIRMED" } });
  await f.services.updateSaleStatus("missing", "CONFIRMED");
  assert.equal(f.data.resources.sales.missing.status, "CONFIRMED");
  await f.services.updateSaleStatus("existing", "CANCELLED");
  assert.equal(f.data.resources.sales.existing, undefined);
});
