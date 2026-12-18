import { normalizeCmsProject, normalizeCmsWorkgroup, type CmsCatalog } from "~/utils/cmsCatalog";

const baseUrl = () => (process.env.STRAPI_URL || "https://strapi.ameciclo.org").replace(/\/$/, "");

export async function getWorkgroups() {
  const response = await fetch(`${baseUrl()}/api/workgroups?populate=icon`);
  if (!response.ok) throw new Error(`Failed to fetch workgroups: ${response.statusText}`);
  const { data } = await response.json();
  return data;
}

let cached: { data: CmsCatalog; expires: number } | undefined;
let pending: Promise<CmsCatalog> | undefined;
let revision = 0;

async function collection(path: string, fields: string[], populate: Record<string, string> = {}) {
  const result: unknown[] = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({
      "pagination[page]": String(page), "pagination[pageSize]": "100", ...populate,
    });
    fields.forEach((field, index) => params.set(`fields[${index}]`, field));
    const response = await fetch(`${baseUrl()}/api/${path}?${params}`, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Strapi indisponível (${response.status}).`);
    const body = await response.json();
    if (!Array.isArray(body.data)) throw new Error("Resposta inválida do Strapi.");
    result.push(...body.data);
    const totalPages = body.meta?.pagination?.pageCount || 1;
    if (page >= totalPages) break;
    if (page >= 100) throw new Error("Catálogo excede o limite de paginação.");
  }
  return result;
}

export async function getStrapiCatalog(force = false): Promise<CmsCatalog> {
  if (!force && cached && cached.expires > Date.now()) return cached.data;
  if (!force && pending) return pending;
  const startedAtRevision = revision;
  const request = (async () => {
    const [projects, workgroups] = await Promise.all([
      collection("projects", ["name", "slug", "description", "goal", "project_status", "startDate", "endDate"], {
        "populate[workgroup][fields][0]": "name",
        "populate[media][fields][0]": "url", "populate[media][fields][1]": "alternativeText",
      }),
      collection("workgroups", ["name", "directive"]),
    ]);
    const data = {
      projects: projects.map((item) => normalizeCmsProject(item, baseUrl())).filter((item) => item.documentId && item.name),
      workgroups: workgroups.map(normalizeCmsWorkgroup).filter((item) => item.documentId && item.name),
    };
    if (startedAtRevision === revision) cached = { data, expires: Date.now() + 60_000 };
    return data;
  })();
  pending = request;
  try { return await request; } finally { if (pending === request) pending = undefined; }
}

export async function getStrapiProjects() {
  return (await getStrapiCatalog()).projects;
}

export async function loadStrapiCatalog() {
  try {
    return { catalog: await getStrapiCatalog(), cmsError: null };
  } catch (error) {
    console.error("[Strapi] Falha ao carregar catálogo", error);
    return { catalog: { projects: [], workgroups: [] } as CmsCatalog,
      cmsError: "Não foi possível consultar o Strapi agora. As associações não foram carregadas; tente novamente." };
  }
}

export function canUpdateStrapiProjects() { return !!process.env.STRAPI_API_TOKEN; }

/** Only the existing relation is edited. Project content remains exclusively managed by Strapi. */
export async function updateStrapiProjectWorkgroup(projectId: string, workgroupId: string | null) {
  if (!/^[a-zA-Z0-9_-]+$/.test(projectId) ||
    (workgroupId !== null && !/^[a-zA-Z0-9_-]+$/.test(workgroupId))) throw new Error("ID do Strapi inválido.");
  const token = process.env.STRAPI_API_TOKEN;
  if (!token) throw new Error("Configure STRAPI_API_TOKEN no servidor para editar associações.");
  const response = await fetch(`${baseUrl()}/api/projects/${encodeURIComponent(projectId)}`, {
    method: "PUT", signal: AbortSignal.timeout(12000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ data: { workgroup: workgroupId } }),
  });
  if (!response.ok) {
    if (response.status === 400) {
      const body: unknown = await response.json().catch(() => null);
      const error = body && typeof body === "object" && "error" in body ? body.error : null;
      const message = error && typeof error === "object" && "message" in error ? error.message : null;
      if (typeof message === "string" && /^Invalid key workgroup(?:\b|$)/i.test(message)) {
        throw new Error("O Strapi recusou o campo workgroup. Confira se o token tem permissão find em Workgroup e update em Project.");
      }
    }
    throw new Error(response.status === 401 || response.status === 403
      ? "O token do servidor não tem permissão para atualizar projetos no Strapi."
      : `Não foi possível salvar a associação no Strapi (${response.status}).`);
  }
  cached = undefined;
  pending = undefined;
  revision++;
}
