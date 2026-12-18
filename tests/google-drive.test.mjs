import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = new URL("../", import.meta.url);
// Transpile the actual source, injecting in-memory service doubles; no Firebase/Google credentials or writes.
function load(path, mocks = {}) {
  const source = readFileSync(new URL(path, root), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled)(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name), module, module.exports,
  );
  return module.exports;
}

const { searchCachedFolders, resolveDriveGroup } = load("app/utils/driveFolders.ts");
const folder = (id, name) => ({ id, name });

test("GT selection remains empty unless an explicit known key/chat/folder is supplied", () => {
  const group = { firebaseKey: "pesquisa", chatId: "-1001234", folderId: "root123" };
  assert.equal(resolveDriveGroup([group], ""), undefined);
  assert.equal(resolveDriveGroup([group], "unknown"), undefined);
  for (const id of ["pesquisa", "-1001234", "root123"]) assert.equal(resolveDriveGroup([group], id), group);
});

test("search finds cached grandchildren ignoring case/accents and returns the full path", () => {
  const levels = {
    root: { children: { a: folder("a", "Projetos") } },
    a: { children: { b: folder("b", "Formação") } },
    b: { children: {} },
    orphan: { children: { hidden: folder("hidden", "Formação fora da raiz") } },
  };
  const result = searchCachedFolders(levels, folder("root", "Pesquisa"), "FORMACAO");
  assert.deepEqual(result.results.map((item) => item.id), ["b"]);
  assert.deepEqual(result.results[0].breadcrumb.map((item) => item.id), ["root", "a", "b"]);
  assert.equal(result.incomplete, false);
});

test("search handles cycles, missing levels and empty queries without claiming complete indexing", () => {
  const levels = { root: { children: { a: folder("a", "A"), root: folder("root", "Raiz") } } };
  const result = searchCachedFolders(levels, folder("root", "GT"), "a");
  assert.equal(result.results.length, 1);
  assert.equal(result.incomplete, true);
  assert.deepEqual(searchCachedFolders({}, folder("root", "GT"), "").results, []);
});

const { verifyTelegramInitData } = load("app/utils/telegramInitData.server.ts", {
  "~/api/firebaseConnection.server": { getUsersFirebase: async () => ({}) },
  "~/utils/types": { UserCategory: { ANY_USER: "ANY_USER" } },
});
function signTelegram(age = 0, token = "test-token", key = "WebAppData") {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000) - age),
    query_id: "signed-query", user: JSON.stringify({ id: 12345, first_name: "Teste" }),
  });
  const check = Array.from(params).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = createHmac("sha256", key).update(token).digest();
  params.set("hash", createHmac("sha256", secret).update(check).digest("hex"));
  return params.toString();
}
test("Telegram validates WebAppData signatures and rejects tampering, expiry and wrong secrets", () => {
  assert.equal(verifyTelegramInitData(signTelegram(), "test-token").id, 12345);
  assert.equal(verifyTelegramInitData(signTelegram(), "different-token"), null);
  assert.equal(verifyTelegramInitData(signTelegram(86401), "test-token"), null);
  assert.equal(verifyTelegramInitData(signTelegram(-60), "test-token"), null);
  assert.equal(verifyTelegramInitData(signTelegram(0, "test-token", "bot-token"), "test-token"), null);
  const tampered = new URLSearchParams(signTelegram());
  tampered.set("user", JSON.stringify({ id: 999999 }));
  assert.equal(verifyTelegramInitData(tampered.toString(), "test-token"), null);
});

function fixture({ deny = false, failMove = false, metadataParents } = {}) {
  const records = new Map();
  const removals = [];
  const moves = [];
  const group = { firebaseKey: "Pesquisa", chatId: "-10012345678", folderId: "root_folder_12345" };
  const db = { ref(path) { return {
    once: async () => ({ val: () => records.get(path) || null }),
    set: async (value) => { records.set(path, value); },
    update: async (value) => { records.set(path, { ...records.get(path), ...value }); },
    remove: async () => { removals.push(path); },
  }; } };
  const makeFile = async (title) => ({ id: "created_file_12345", title });
  const { action } = load("app/routes/api.google-drive.actions.tsx", {
    "~/api/driveAuth.server": {
      requireDriveUser: async () => {
        if (deny) throw new Response("denied", { status: 401 });
        return { userId: "12345" };
      },
      authenticateDriveTelegram: async () => new Response("unauthorized", { status: 403 }),
    },
    "~/api/googleDrive.server": {
      createFolder: async (name) => ({ id: "created_folder_12345", name }),
      createDocument: makeFile, createSheet: makeFile, createPresentation: makeFile, createForm: makeFile,
      getDocumentUrl: (_, id) => `https://drive.google.com/open?id=${id}`,
      getFileMetadata: async (id) => ({ id, name: "Arquivo", parents: metadataParents || [group.folderId] }),
      moveDocumentToFolder: async (id, destination) => {
        if (failMove) throw new Error("insufficient permissions");
        moves.push([id, destination]); return { name: "Arquivo" };
      },
    },
    "~/api/googleDriveFolderCache.server": {
      getDriveWorkgroup: async () => group,
      getDriveCacheId: (g) => g.chatId,
      isWorkgroupRoot: async (id) => id === group.folderId,
      requireFolderInWorkgroup: async (_, id) => {
        if (id === "foreign_folder_12345") throw new Response("foreign", { status: 403 });
      },
    },
    "~/api/firebaseAdmin.server": { __esModule: true, default: db },
  });
  const call = async (payload, headers = {}) => action({ request: new Request("https://ameciclistas.test/api/google-drive/actions", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
  }) });
  return { call, records, removals, moves, group };
}

test("creation persists a per-user pending item and uses the server-configured institutional root", async () => {
  const f = fixture();
  const response = await f.call({
    intent: "create-file", workgroupId: "Pesquisa", fileType: "documento", title: "Teste",
    destinationFolderId: "untrusted_destination",
  });
  assert.equal(response.status, 200);
  const pending = f.records.get("drive_pending_moves/created_file_12345");
  assert.equal(pending.createdBy, "12345");
  assert.equal(pending.workgroupId, "Pesquisa");
  assert.equal(pending.status, "created");
  assert.deepEqual(f.moves, [["created_file_12345", f.group.folderId]]);
});

test("folder creation enters the same pending flow and invalidates the bot's chatId cache namespace", async () => {
  const f = fixture();
  const result = await (await f.call({ intent: "create-folder", workgroupId: "Pesquisa", title: "Pasta" })).json();
  assert.equal(result.ok, true);
  assert.equal(f.records.get("drive_pending_moves/created_folder_12345").documentType, "pasta");
  assert.deepEqual(f.removals, [`folders/workgroup_${f.group.chatId}/levels/${f.group.folderId}`]);
});

test("a post-creation move failure retains the pending ID and reports partial success instead of requesting recreation", async () => {
  const f = fixture({ failMove: true });
  const result = await (await f.call({ intent: "create-file", fileType: "planilha", title: "Teste", workgroupId: "Pesquisa" })).json();
  assert.equal(result.ok, true);
  assert.match(result.warning, /não crie novamente/);
  assert.equal(result.file.id, "created_file_12345");
  assert.equal(f.records.get("drive_pending_moves/created_file_12345").status, "created");
});

test("moving needs no file type and does not create a phantom pending record", async () => {
  const f = fixture();
  const result = await (await f.call({
    intent: "move-file", documentId: "existing_file_12345",
    workgroupId: "Pesquisa", destinationFolderId: "subfolder_12345",
  })).json();
  assert.equal(result.ok, true);
  assert.equal(result.moved.id, "existing_file_12345");
  assert.equal(f.records.size, 0);
});

test("confirm root rejects another user's pending item and never creates nonexistent records", async () => {
  const f = fixture();
  const response = await f.call({ intent: "resolve-pending", documentId: "unknown_file_12345" });
  assert.equal(response.status, 404);
  f.records.set("drive_pending_moves/other_file_12345", { createdBy: "other", status: "created" });
  assert.equal((await f.call({ intent: "resolve-pending", documentId: "other_file_12345" })).status, 404);
  assert.equal(f.records.get("drive_pending_moves/other_file_12345").status, "created");
});

test("confirm root succeeds only when Drive metadata still places the owned pending item at the GT root", async () => {
  const f = fixture();
  const record = {
    documentId: "existing_file_12345", createdBy: "12345",
    status: "created", workgroupId: "Pesquisa",
  };
  f.records.set("drive_pending_moves/existing_file_12345", record);
  assert.equal((await f.call({ intent: "resolve-pending", documentId: record.documentId })).status, 200);
  assert.equal(f.records.get("drive_pending_moves/existing_file_12345").status, "resolved");
  const outside = fixture({ metadataParents: ["another_folder_12345"] });
  outside.records.set("drive_pending_moves/existing_file_12345", record);
  assert.equal((await outside.call({ intent: "resolve-pending", documentId: record.documentId })).status, 409);
  assert.equal(outside.records.get("drive_pending_moves/existing_file_12345").status, "created");
});

test("invalid IDs, foreign destinations, unauthenticated users and cross-origin mutations are rejected", async () => {
  const f = fixture();
  assert.equal((await f.call({ intent: "move-file", documentId: "../subscribers", destinationFolderId: "subfolder_12345" })).status, 400);
  assert.equal((await f.call({ intent: "move-file", documentId: "existing_file_12345", destinationFolderId: "foreign_folder_12345" })).status, 403);
  const denied = fixture({ deny: true });
  assert.equal((await denied.call({ intent: "create-file" })).status, 401);
  assert.equal((await f.call({ intent: "create-file" }, { Origin: "https://attacker.test" })).status, 403);
  assert.equal(f.moves.length, 0);
});

test("production Drive authentication ignores unsigned query/cookie identities and development personas", async () => {
  const oldEnv = process.env.NODE_ENV;
  const oldSecret = process.env.WEB_SESSION_SECRET;
  process.env.NODE_ENV = "production";
  process.env.WEB_SESSION_SECRET = "test-only-secret";
  try {
    const { getDriveUser } = load("app/api/driveAuth.server.ts", {
      "./webAuth.server": { getWebUser: async () => null },
      "./firebaseAdmin.server": { __esModule: true, default: { ref() { throw new Error("Unverified identity must not query roles"); } } },
      "~/utils/authMiddleware": { getUserPermissions() { throw new Error("Dev bypass must not run in production"); } },
      "~/utils/telegramInitData.server": { getVerifiedTelegramUser: async () => null },
      "~/utils/isAuthorized": { isAuth: () => false },
      "~/utils/types": { UserCategory: { AMECICLISTAS: "AMECICLISTAS" } },
    });
    assert.equal(await getDriveUser(new Request("https://ameciclistas.test/google-drive?userId=12345", {
      headers: { Cookie: "telegram_user_id=12345; devUser=%7B%22id%22%3A12345%7D" },
    })), null);
  } finally {
    if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnv;
    if (oldSecret === undefined) delete process.env.WEB_SESSION_SECRET; else process.env.WEB_SESSION_SECRET = oldSecret;
  }
});
