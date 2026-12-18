import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, mocks = {}, globals = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", "fetch", "process", compiled)(
    (name) => Object.hasOwn(mocks, name) ? mocks[name] : require(name), module, module.exports,
    globals.fetch || globalThis.fetch, globals.process || process,
  );
  return module.exports;
}
const organization = load("app/utils/organization.ts");
const cms = load("app/utils/cmsCatalog.ts", {
  "./organization": organization, "./workgroupPresentation": load("app/utils/workgroupPresentation.ts"),
});

test("the image's directives/axes have distinct colors, labeled sections and a transversal institutional filter", () => {
  for (const [name, section] of [
    ["Pesquisa", "incidir"], ["Formação Externa", "articular"], ["Cultura", "cultuar"],
    ["Coordenação", "funcionamento"], ["Tecnologia", "ampliacao"], ["Ciclopreta", "participacao"],
  ]) assert.equal(organization.getOrganizationSection({ name }).id, section);
  assert.equal(organization.getOrganizationSection({ name: "DEVTEST" }).id, "unclassified");
  assert.equal(organization.getOrganizationSection({ name: "constructor" }).id, "unclassified");
  assert.equal(organization.getOrganizationSection({ name: "Mulheres" }, "cultuar").id, "participacao");
  assert.equal(organization.getOrganizationSection({ name: "Pesquisa", organizationSection: "ampliacao" }).id, "ampliacao");
  assert.equal(organization.matchesOrganization("funcionamento", "fortalecer"), true);
  assert.equal(organization.matchesOrganization("ampliacao", "fortalecer"), true);
  assert.equal(organization.matchesOrganization("participacao", "fortalecer"), true);
  assert.equal(organization.matchesOrganization("cultuar", "fortalecer"), false);
  assert.equal(organization.organizationFilter("unknown"), "all");
  assert.equal(new Set(organization.ORGANIZATION_SECTIONS.map((item) => item.color)).size, organization.ORGANIZATION_SECTIONS.length);
});

test("organizational filter changes stay local but changes to authentication context do not", () => {
  const current = new URL("https://ameciclistas.test/projetos?userId=123");
  assert.equal(organization.isOrganizationFilterNavigation(current, new URL(`${current}&estrutura=incidir`)), true);
  assert.equal(organization.isOrganizationFilterNavigation(current, new URL("https://ameciclistas.test/projetos?userId=456&estrutura=incidir")), false);
  assert.equal(organization.isOrganizationFilterNavigation(current, current), false);
  assert.equal(organization.isOrganizationFilterNavigation(current, new URL("https://ameciclistas.test/grupos-de-trabalho")), false);
});

test("CMS workgroup matching is exact, supports known aliases and does not invent project associations", () => {
  const groups = [
    { documentId: "tech", name: "Tecnologia da Informação" },
    { documentId: "research", name: "Pesquisa" },
  ];
  assert.equal(cms.matchCmsWorkgroup({ name: "Tecnologia" }, groups).documentId, "tech");
  assert.equal(cms.matchCmsWorkgroup({ name: "Pesquisa", strapiWorkgroupId: "tech" }, groups).documentId, "tech");
  assert.equal(cms.matchCmsWorkgroup({ name: "Pesquisa", strapiWorkgroupId: null }, groups), undefined);
  assert.equal(cms.matchCmsWorkgroup({ name: "Pesquisa", strapiWorkgroupId: "stale" }, groups), undefined);
  assert.equal(cms.matchCmsWorkgroup({ name: "DEVTEST" }, groups), undefined);
  assert.equal(cms.matchCmsWorkgroup({ name: "Pesquisa" }, [...groups, { documentId: "duplicate", name: "Pesquisa" }]), undefined);
});

test("project management shows alphabetically ordered GTs with configured or suggested emoji", () => {
  const groups = [
    { documentId: "tech", name: "Tecnologia da Informação" },
    { documentId: "research", name: "Pesquisa" },
    { documentId: "comm", name: "Comunicação" },
  ];
  const display = cms.presentCmsWorkgroups(groups, [
    { name: "Tecnologia", emoji: "🛠️" },
    { name: "Pesquisa", emoji: "🔭", strapiWorkgroupId: "research" },
  ]);
  assert.deepEqual(display.map((group) => [group.name, group.emoji]), [
    ["Comunicação", "📣"], ["Pesquisa", "🔭"], ["Tecnologia da Informação", "🛠️"],
  ]);
  assert.equal(groups[0].name, "Tecnologia da Informação");
  assert.equal(cms.presentCmsWorkgroups(groups, [
    { name: "Pesquisa", emoji: "🔭" }, { name: "Pesquisa", emoji: "🧪" },
  ])[1].emoji, "🔬");
});

test("only current local workgroups and participation movements are selectable, without deleting legacy groups", () => {
  const groups = [
    { documentId: "research", name: "Pesquisa" },
    { documentId: "women", name: "Mulheres" },
    { documentId: "ciclo", name: "Ciclopreto" },
    { documentId: "bpr", name: "Bota Pra Rodar" },
    { documentId: "count", name: "Contagem de Ciclistas" },
    { documentId: "dev", name: "DEVTEST" },
  ];
  const local = [{ name: "Pesquisa" }, { name: "DEVTEST" }, { name: "Bota Pra Rodar", labels: { oculto: true } }];
  assert.deepEqual(cms.currentCmsWorkgroups(groups, local).map((g) => g.documentId), ["research", "women", "ciclo"]);
  assert.equal(groups.length, 6);
});

test("CMS adapters preserve document IDs/relations, handle nulls and reject unsafe media URLs", () => {
  const modern = cms.normalizeCmsProject({
    documentId: "project", name: "Projeto", project_status: "ongoing",
    workgroup: { documentId: "research", name: "Pesquisa" }, media: { url: "/uploads/test.jpg" },
    secret: "not-for-the-client",
  }, "https://strapi.ameciclo.org");
  assert.equal(modern.workgroupId, "research");
  assert.equal(modern.imageUrl, "https://strapi.ameciclo.org/uploads/test.jpg");
  assert.equal(Object.hasOwn(modern, "secret"), false);
  const legacy = cms.normalizeCmsProject({
    id: 10, attributes: { name: "Legacy", workgroup: { data: { id: 2, attributes: { name: "GT" } } }, media: { data: null } },
  }, "https://strapi.ameciclo.org");
  assert.equal(legacy.documentId, "10");
  assert.equal(legacy.workgroupId, "2");
  assert.equal(legacy.imageUrl, null);
  const empty = cms.normalizeCmsProject({ documentId: "empty", name: "Empty", workgroup: null, media: { url: "javascript:alert(1)" } }, "https://strapi.ameciclo.org");
  assert.equal(empty.workgroupId, null);
  assert.equal(empty.imageUrl, null);
});

test("CMS reads paginate and cache; writes use only the native relation and invalidate the cache", async () => {
  const calls = [];
  const service = load("app/api/cms.server.ts", { "~/utils/cmsCatalog": cms }, {
    process: { env: { STRAPI_API_TOKEN: "test-only-secret" } },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (options?.method === "PUT") return new Response(JSON.stringify({ data: {} }), { status: 200 });
      const parsed = new URL(url);
      const page = Number(parsed.searchParams.get("pagination[page]"));
      const projects = parsed.pathname.endsWith("/projects");
      return new Response(JSON.stringify({
        data: projects ? [{ documentId: `p${page}`, name: `Projeto ${page}`, workgroup: null }] : [{ documentId: "research", name: "Pesquisa", directive: "incidir" }],
        meta: { pagination: { pageCount: projects ? 2 : 1 } },
      }), { status: 200 });
    },
  });
  const catalog = await service.getStrapiCatalog();
  assert.equal(catalog.projects.length, 2);
  assert.equal(calls.length, 3);
  assert.equal(catalog.projects[0].workgroupId, null);
  await service.getStrapiCatalog();
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => !call.url.includes("populate=*")));
  await service.updateStrapiProjectWorkgroup("p1", "research");
  const write = calls.find((call) => call.options.method === "PUT");
  assert.deepEqual(JSON.parse(write.options.body), { data: { workgroup: "research" } });
  assert.equal(write.options.headers.Authorization, "Bearer test-only-secret");
  await service.getStrapiCatalog();
  assert.equal(calls.length, 7);
  await assert.rejects(() => service.updateStrapiProjectWorkgroup("../private", "research"));
});

test("CMS failures are explicit, never reported as a successfully empty catalogue or written to Firebase", async () => {
  const service = load("app/api/cms.server.ts", { "~/utils/cmsCatalog": cms }, {
    process: { env: {} }, fetch: async () => new Response("unavailable", { status: 503 }),
  });
  const result = await service.loadStrapiCatalog();
  assert.match(result.cmsError, /Não foi possível/);
  assert.deepEqual(result.catalog.projects, []);
  assert.equal(service.canUpdateStrapiProjects(), false);
  await assert.rejects(() => service.updateStrapiProjectWorkgroup("p1", null), /STRAPI_API_TOKEN/);
});

test("Strapi restricted relation validation explains the workgroup find permission without exposing server details", async () => {
  const service = load("app/api/cms.server.ts", { "~/utils/cmsCatalog": cms }, {
    process: { env: { STRAPI_API_TOKEN: "test-only-secret" } },
    fetch: async () => new Response(JSON.stringify({ error: { message: "Invalid key workgroup", details: "private" } }), { status: 400 }),
  });
  await assert.rejects(() => service.updateStrapiProjectWorkgroup("project", "group"),
    (error) => /find em Workgroup/.test(error.message) && !error.message.includes("private"));
});

function projectFixture({ editor = true, enabled = true, currentGroup = null, groups = [{ name: "Pesquisa" }] } = {}) {
  const writes = [];
  const module = load("app/routes/projetos_.gestao.tsx", {
    "~/api/organization.server": {},
    "~/api/firebaseConnection.server": { getWorkgroups: async () => groups },
    "~/api/cms.server": {
      canUpdateStrapiProjects: () => enabled,
      getStrapiCatalog: async () => ({ projects: [{ documentId: "project", workgroupId: currentGroup }], workgroups: [{ documentId: "research", name: "Pesquisa" }] }),
      updateStrapiProjectWorkgroup: async (...args) => writes.push(args),
    },
    "~/api/organizationAuth.server": { getProjectEditor: async () => editor ? { userId: "coordinator" } : null },
    "~/utils/authMiddleware": { requireAuth: () => (loader) => loader },
    "~/utils/types": { UserCategory: { AMECICLISTAS: "AMECICLISTAS", AMECICLO_COORDINATORS: "AMECICLO_COORDINATORS" } },
    "~/utils/useAuth": {}, "~/utils/isAuthorized": {}, "~/utils/cmsCatalog": cms,
    "~/utils/organization": organization, "~/components/OrganizationFilter": {}, "~/utils/workgroupPresentation": {},
  });
  const call = async (fields = {}, origin) => {
    const body = new FormData();
    for (const [key, value] of Object.entries({ intent: "associate", projectId: "project", workgroupId: "research", expectedWorkgroupId: "", ...fields })) {
      body.set(key, value);
    }
    return module.action({ request: new Request("https://ameciclistas.test/projetos/gestao", {
      method: "POST", body, headers: origin ? { Origin: origin } : undefined,
    }) });
  };
  return { call, writes };
}
test("project association requires verified coordination and explicit server write configuration", async () => {
  const denied = projectFixture({ editor: false });
  assert.equal((await denied.call()).status, 403);
  assert.equal(denied.writes.length, 0);
  const disabled = projectFixture({ enabled: false });
  assert.equal((await disabled.call()).status, 503);
  assert.equal(disabled.writes.length, 0);
  const legacy = projectFixture({ groups: [] });
  assert.equal((await legacy.call()).status, 400);
  assert.equal(legacy.writes.length, 0);
});
test("project association validates canonical records, detects stale edits and rejects cross-origin requests", async () => {
  const f = projectFixture();
  assert.equal((await f.call({ projectId: "unknown" })).status, 404);
  assert.equal((await f.call({ workgroupId: "unknown" })).status, 400);
  assert.equal((await f.call({}, "https://attacker.test")).status, 403);
  const changed = projectFixture({ currentGroup: "changed" });
  assert.equal((await changed.call()).status, 409);
  assert.equal(f.writes.length + changed.writes.length, 0);
});
test("project association and explicit disassociation update only Strapi by stable document IDs", async () => {
  const f = projectFixture();
  assert.equal((await f.call()).status, 200);
  assert.deepEqual(f.writes, [["project", "research"]]);
  const unlink = projectFixture({ currentGroup: "research" });
  assert.equal((await unlink.call({ workgroupId: "", expectedWorkgroupId: "research" })).status, 200);
  assert.deepEqual(unlink.writes, [["project", null]]);
});

test("new organizational writes do not use unsigned Telegram IDs or a production dev-session fallback", async () => {
  let reads = 0, webReads = 0;
  const helper = load("app/api/organizationAuth.server.ts", {
    "./webAuth.server": { getWebUser: async () => { webReads++; return { firebaseId: "forged" }; } },
    "./firebaseAdmin.server": { __esModule: true, default: { ref: () => { reads++; return { once: async () => ({ val: () => "AMECICLO_COORDINATORS" }) }; } } },
    "~/utils/telegramInitData.server": { getVerifiedTelegramUser: async () => null },
    "~/utils/authMiddleware": { getUserPermissions: async () => { throw new Error("Must not use the legacy guard in production"); } },
    "~/utils/isAuthorized": { isAuth: (roles, role) => roles.includes(role) },
    "~/utils/types": { UserCategory: { AMECICLO_COORDINATORS: "AMECICLO_COORDINATORS" } },
  }, { process: { env: { NODE_ENV: "production" } } });
  assert.equal(await helper.getOrganizationEditor(new Request("https://ameciclistas.test/projetos?userId=coordinator", {
    headers: { Cookie: "telegram_user_id=coordinator" },
  })), null);
  assert.equal(reads, 0);
  assert.equal(webReads, 0);
});

test("organization editing rechecks the current Firebase role instead of trusting the role cached in a web session", async () => {
  let role = "AMECICLISTAS";
  const helper = load("app/api/organizationAuth.server.ts", {
    "./webAuth.server": { getWebUser: async () => ({ firebaseId: "real-session-user", category: "AMECICLO_COORDINATORS" }) },
    "./firebaseAdmin.server": { __esModule: true, default: { ref: (path) => {
      assert.equal(path, "subscribers/real-session-user/role");
      return { once: async () => ({ val: () => role }) };
    } } },
    "~/utils/telegramInitData.server": { getVerifiedTelegramUser: async () => null },
    "~/utils/authMiddleware": {},
    "~/utils/isAuthorized": { isAuth: (roles, required) => roles.includes(required) },
    "~/utils/types": { UserCategory: { AMECICLO_COORDINATORS: "AMECICLO_COORDINATORS" } },
  }, { process: { env: { NODE_ENV: "production", WEB_SESSION_SECRET: "test-configured-secret" } } });
  const request = new Request("https://ameciclistas.test/projetos?userId=someone-else");
  assert.equal(await helper.getOrganizationEditor(request), null);
  role = "AMECICLO_COORDINATORS";
  assert.deepEqual(await helper.getOrganizationEditor(request), { userId: "real-session-user" });
});

test("project management enforces project coordinator hierarchy with current server-side role", async () => {
  let role = "AMECICLISTAS";
  const types = { UserCategory: {
    ANY_USER: "ANY_USER", AMECICLISTAS: "AMECICLISTAS",
    PROJECT_COORDINATORS: "PROJECT_COORDINATORS", AMECICLO_COORDINATORS: "AMECICLO_COORDINATORS",
  } };
  const authorization = load("app/utils/isAuthorized.ts", { "~/utils/types": types });
  const helper = load("app/api/organizationAuth.server.ts", {
    "./webAuth.server": { getWebUser: async () => ({ firebaseId: "user", category: "AMECICLO_COORDINATORS" }) },
    "./firebaseAdmin.server": { __esModule: true, default: { ref: () => ({ once: async () => ({ val: () => role }) }) } },
    "~/utils/telegramInitData.server": { getVerifiedTelegramUser: async () => null },
    "~/utils/authMiddleware": {},
    "~/utils/isAuthorized": authorization,
    "~/utils/types": types,
  }, { process: { env: { NODE_ENV: "production", WEB_SESSION_SECRET: "configured" } } });
  const request = new Request("https://ameciclistas.test/projetos/gestao");
  for (const denied of ["ANY_USER", "AMECICLISTAS", "unknown"]) {
    role = denied;
    assert.equal(await helper.getProjectEditor(request), null);
  }
  for (const allowed of ["PROJECT_COORDINATORS", "AMECICLO_COORDINATORS"]) {
    role = allowed;
    assert.deepEqual(await helper.getProjectEditor(request), { userId: "user" });
  }
  role = "PROJECT_COORDINATORS";
  assert.equal(await helper.getOrganizationEditor(request), null);
});

test("management loader and Telegram load action do not return catalog to unauthorized users", async () => {
  let reads = 0;
  const route = load("app/routes/projetos_.gestao.tsx", {
    "~/api/firebaseConnection.server": { getWorkgroups: async () => [] },
    "~/utils/cmsCatalog": cms,
    "~/api/cms.server": {
      canUpdateStrapiProjects: () => true,
      getStrapiCatalog: async () => { reads++; return { projects: [], workgroups: [] }; },
    },
    "~/api/organizationAuth.server": { getProjectEditor: async (_request, initData) => initData === "verified" ? { userId: "1" } : null },
  });
  const request = new Request("https://ameciclistas.test/projetos/gestao");
  assert.deepEqual(await (await route.loader({ request })).json(), { authorized: false });
  const post = async (initData) => route.action({ request: new Request(request.url, {
    method: "POST", body: new URLSearchParams({ intent: "load", telegramInitData: initData }),
  }) });
  assert.equal((await post("forged")).status, 403);
  assert.equal(reads, 0);
  assert.equal((await post("verified")).status, 200);
  assert.equal(reads, 1);
});

test("project management action checks actual roles and signed Telegram identity before writing", async () => {
  let role = "AMECICLISTAS";
  let writes = 0;
  const types = { UserCategory: {
    ANY_USER: "ANY_USER", AMECICLISTAS: "AMECICLISTAS",
    PROJECT_COORDINATORS: "PROJECT_COORDINATORS", AMECICLO_COORDINATORS: "AMECICLO_COORDINATORS",
  } };
  const helper = load("app/api/organizationAuth.server.ts", {
    "./webAuth.server": { getWebUser: async () => null },
    "./firebaseAdmin.server": { __esModule: true, default: { ref: () => ({ once: async () => ({ val: () => role }) }) } },
    "~/utils/telegramInitData.server": { getVerifiedTelegramUser: async (request) =>
      request.headers.get("x-telegram-init-data") === "signed" ? { userId: "123" } : null },
    "~/utils/authMiddleware": {},
    "~/utils/isAuthorized": load("app/utils/isAuthorized.ts", { "~/utils/types": types }),
    "~/utils/types": types,
  }, { process: { env: { NODE_ENV: "production", WEB_SESSION_SECRET: "configured" } } });
  const route = load("app/routes/projetos_.gestao.tsx", {
    "~/api/firebaseConnection.server": { getWorkgroups: async () => [{ name: "Grupo", strapiWorkgroupId: "g" }] },
    "~/utils/cmsCatalog": cms,
    "~/api/cms.server": {
      canUpdateStrapiProjects: () => true,
      getStrapiCatalog: async () => ({ projects: [{ documentId: "p", workgroupId: null }], workgroups: [{ documentId: "g" }] }),
      updateStrapiProjectWorkgroup: async () => { writes++; },
    },
    "~/api/organizationAuth.server": helper,
  });
  const post = (initData) => route.action({ request: new Request("https://ameciclistas.test/projetos/gestao?userId=123", {
    method: "POST", headers: { Cookie: "telegram_user_id=123" },
    body: new URLSearchParams({ intent: "associate", projectId: "p", workgroupId: "g", expectedWorkgroupId: "", telegramInitData: initData }),
  }) });
  assert.equal((await post("signed")).status, 403);
  role = "PROJECT_COORDINATORS";
  assert.equal((await post("forged")).status, 403);
  assert.equal(writes, 0);
  assert.equal((await post("signed")).status, 200);
  role = "AMECICLO_COORDINATORS";
  assert.equal((await post("signed")).status, 200);
  assert.equal(writes, 2);
});
