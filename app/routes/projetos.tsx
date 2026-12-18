import { json, type LoaderFunctionArgs } from "@remix-run/node";
import { Link, useLoaderData, useSearchParams, type ShouldRevalidateFunction } from "@remix-run/react";
import { type ReactNode } from "react";
import { loadOrganizationData } from "~/api/organization.server";
import { getProjectEditor } from "~/api/organizationAuth.server";
import { requireAuth } from "~/utils/authMiddleware";
import { UserCategory } from "~/utils/types";
import { useAuth } from "~/utils/useAuth";
import { isAuth } from "~/utils/isAuthorized";
import { currentCmsWorkgroups, matchCmsWorkgroup, PROJECT_STATUS_LABELS } from "~/utils/cmsCatalog";
import { getOrganizationSection, isOrganizationFilterNavigation, matchesOrganization, organizationFilter } from "~/utils/organization";
import { OrganizationBadge, OrganizationFilter } from "~/components/OrganizationFilter";
import { getWorkgroupEmoji } from "~/utils/workgroupPresentation";

async function loadProjects({ request }: LoaderFunctionArgs) {
  const [data, editor] = await Promise.all([loadOrganizationData(), getProjectEditor(request)]);
  return json({ ...data, workgroups: data.workgroups.filter((group) => !group.labels?.oculto),
    canManage: !!editor },
    { headers: { "Cache-Control": "private, no-store" } });
}
export const loader = requireAuth(UserCategory.AMECICLISTAS)(loadProjects);
export const shouldRevalidate: ShouldRevalidateFunction = ({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }) =>
  !formMethod && isOrganizationFilterNavigation(currentUrl, nextUrl) ? false : defaultShouldRevalidate;

export default function Projetos() {
  const { workgroups, catalog, cmsError, canManage } = useLoaderData<typeof loadProjects>();
  const { userPermissions } = useAuth();
  const showManagement = canManage || isAuth(userPermissions, UserCategory.PROJECT_COORDINATORS);
  const [params, setParams] = useSearchParams();
  const filter = organizationFilter(params.get("estrutura"));
  const groupFilter = params.get("grupo") || "";
  const status = params.get("situacao") || "";
  const query = (params.get("busca") || "").trim().toLocaleLowerCase("pt-BR");
  const focusedProject = params.get("projeto");
  const publicGroups = workgroups.filter((group) => !group.labels?.oculto);
  const selectableGroups = currentCmsWorkgroups(catalog.workgroups, publicGroups)
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const groupInfo = (id: string | null) => {
    const cmsGroup = catalog.workgroups.find((group) => group.documentId === id);
    const matches = publicGroups.filter((group) => matchCmsWorkgroup(group, catalog.workgroups)?.documentId === id);
    const group = matches.length === 1 ? matches[0] : undefined;
    return {
      cmsGroup, group,
      section: getOrganizationSection(group || { name: cmsGroup?.name || "" }, cmsGroup?.directive),
    };
  };
  const visible = catalog.projects.filter((project) =>
    matchesOrganization(groupInfo(project.workgroupId).section.id, filter) &&
    (!groupFilter || (groupFilter === "unassigned" ? !project.workgroupId : project.workgroupId === groupFilter)) &&
    (!status || project.status === status) &&
    (!query || `${project.name} ${project.description}`.toLocaleLowerCase("pt-BR").includes(query)) &&
    (!focusedProject || focusedProject === project.documentId),
  ).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  function changeParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value); else next.delete(key);
    next.delete("projeto");
    setParams(next, { replace: key === "busca", preventScrollReset: true });
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <Link to="/" className="text-sm text-teal-700 hover:underline">← Menu principal</Link>
      <header className="my-6 flex flex-wrap justify-between gap-3">
        <div><h1 className="text-2xl">Projetos da Ameciclo</h1>
          <p className="mt-2 text-sm text-gray-600">Catálogo do Strapi, o mesmo que alimenta o site. Veja o GT responsável e sua posição na estrutura.</p></div>
        <div className="flex gap-2 self-start">
          {showManagement && <Link to="/projetos/gestao" className="rounded-lg bg-orange-500 px-3 py-2 text-sm text-white">Gestão de projetos</Link>}
          <Link to="/grupos-de-trabalho" className="rounded-lg border px-3 py-2 text-sm text-teal-700">Ver grupos →</Link>
        </div>
      </header>
      <p className="mb-4 text-xs text-gray-500">As cores dos projetos seguem a estrutura do GT responsável. Projetos sem GT permanecem sem classificação até serem associados.</p>
      {cmsError ? <div role="alert" className="rounded-lg bg-amber-50 p-4 text-amber-900">{cmsError}</div> : <>
        <OrganizationFilter value={filter} onChange={(value) => changeParam("estrutura", value)}
          sections={catalog.projects.map((project) => groupInfo(project.workgroupId).section.id)} noun="projetos" />
        <div className="mb-5 space-y-4 rounded-xl border bg-white p-4">
          <label className="block text-sm font-medium">Buscar projeto
            <input type="search" value={params.get("busca") || ""} onChange={(event) => changeParam("busca", event.target.value)}
              className="mt-1 w-full rounded-lg border p-2 font-normal" placeholder="Nome ou descrição…" />
          </label>
          <div>
            <p className="mb-1.5 text-sm font-medium">Situação</p>
            <div className="flex flex-wrap gap-2">
              <FilterTag active={!status} onClick={() => changeParam("situacao", "")}>Todas</FilterTag>
              {Object.entries(PROJECT_STATUS_LABELS).map(([key, label]) => (
                <FilterTag key={key} active={status === key}
                  onClick={() => changeParam("situacao", status === key ? "" : key)}>{label}</FilterTag>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-sm font-medium">GT responsável</p>
            <div className="flex flex-wrap gap-2">
              <FilterTag active={!groupFilter} onClick={() => changeParam("grupo", "")}>Todos os GTs</FilterTag>
              <FilterTag active={groupFilter === "unassigned"}
                onClick={() => changeParam("grupo", groupFilter === "unassigned" ? "" : "unassigned")}>Sem GT associado</FilterTag>
              {selectableGroups.map((group) => {
                const section = groupInfo(group.documentId).section;
                const active = groupFilter === group.documentId;
                return (
                  <button key={group.documentId} type="button" aria-pressed={active}
                    onClick={() => changeParam("grupo", active ? "" : group.documentId)}
                    className={`rounded-full border-2 px-3 py-1.5 text-xs font-medium transition ${active ? "shadow-sm ring-2 ring-teal-700 ring-offset-2" : "hover:brightness-95"}`}
                    style={{ borderColor: section.color, color: section.color, background: section.background }}>
                    {group.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {focusedProject && <button type="button" onClick={() => { const next = new URLSearchParams(params); next.delete("projeto"); setParams(next); }}
          className="mb-4 text-sm text-teal-700 underline">Mostrar todos os projetos</button>}
        <p className="mb-4 text-sm text-gray-500">{visible.length} projeto(s) nesta seleção · {catalog.projects.filter((project) => !project.workgroupId).length} sem GT associado no catálogo</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {visible.map((project) => {
            const info = groupInfo(project.workgroupId);
            return (
              <article key={project.documentId} className="overflow-hidden rounded-xl border border-t-4 bg-white" style={{ borderTopColor: info.section.color }}>
                {project.imageUrl && <img src={project.imageUrl} alt={project.imageAlt} loading="lazy" className="h-40 w-full object-cover"
                  onError={(event) => { event.currentTarget.hidden = true; }} />}
                <div className="p-5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-lg font-semibold">{project.name}</h2>
                    <span className="shrink-0 rounded bg-gray-100 px-2 py-1 text-xs">{Object.hasOwn(PROJECT_STATUS_LABELS, project.status) ? PROJECT_STATUS_LABELS[project.status] : "Situação não informada"}</span>
                  </div>
                  <div className="my-3"><OrganizationBadge sectionId={info.section.id} /></div>
                  <p className="text-sm text-gray-600 whitespace-pre-line">{project.goal || project.description || "Sem resumo no Strapi."}</p>
                  <div className="mt-4 text-sm">
                    <strong>GT responsável: </strong>
                    {info.group ? <Link className="text-teal-700 underline" to={`/grupos-de-trabalho?grupo=${encodeURIComponent(info.group.firebaseKey)}`}>
                      {getWorkgroupEmoji(info.group)} {info.group.title || info.group.name}
                    </Link> : info.cmsGroup?.name || "Ainda não associado"}
                  </div>
                  {info.cmsGroup && !info.group && <p className="mt-1 text-xs text-gray-500">Cadastro do Strapi ainda sem correspondência única com os grupos exibidos na Ameciclistas.</p>}
                  {project.slug && <a href={`https://www.ameciclo.org/projetos/${encodeURIComponent(project.slug)}`} target="_blank" rel="noreferrer"
                    className="mt-3 inline-block text-sm text-teal-700 underline">Ver projeto completo no site ↗</a>}
                </div>
              </article>
            );
          })}
        </div>
        {!visible.length && <p className="rounded-xl border border-dashed p-8 text-center text-gray-500">Nenhum projeto nesta seleção. Ajuste os filtros.</p>}
      </>}
    </main>
  );
}
function FilterTag({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${active ? "border-teal-700 bg-teal-50 text-teal-800" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`}>
      {active ? "✓ " : ""}{children}
    </button>
  );
}
