import { Link, useLoaderData, useSearchParams, type ShouldRevalidateFunction } from "@remix-run/react";
import { UserCategory } from "~/utils/types";
import { requireAuth } from "~/utils/authMiddleware";
import { loader as originalLoader } from "~/handlers/loaders/grupos-de-trabalho";
import { getWorkgroupEmoji } from "~/utils/workgroupPresentation";
import { OrganizationBadge, OrganizationFilter } from "~/components/OrganizationFilter";
import { getOrganizationSection, isOrganizationFilterNavigation, matchesOrganization, organizationFilter, type OrganizationFilter as Filter } from "~/utils/organization";
import { matchCmsWorkgroup } from "~/utils/cmsCatalog";

export const loader = requireAuth(UserCategory.AMECICLISTAS)(originalLoader);
export const shouldRevalidate: ShouldRevalidateFunction = ({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }) =>
  !formMethod && isOrganizationFilterNavigation(currentUrl, nextUrl) ? false : defaultShouldRevalidate;

export default function GruposTrabalho() {
  const { workgroups, catalog, cmsError } = useLoaderData<typeof originalLoader>();
  const [params, setParams] = useSearchParams();
  const filter = organizationFilter(params.get("estrutura"));
  const focusedGroup = params.get("grupo");
  const groups = workgroups.map((group) => {
    const cmsGroup = matchCmsWorkgroup(group, catalog.workgroups);
    return { ...group, cmsGroup, section: getOrganizationSection(group, cmsGroup?.directive) };
  });
  const visible = groups.filter((group) => matchesOrganization(group.section.id, filter) &&
    (!focusedGroup || focusedGroup === group.firebaseKey));

  function changeFilter(value: Filter) {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete("estrutura"); else next.set("estrutura", value);
    next.delete("grupo");
    setParams(next, { preventScrollReset: true });
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <Link to="/" className="text-sm text-teal-700 hover:underline">← Menu principal</Link>
      <header className="my-6 flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl">Grupos e estrutura da Ameciclo</h1>
          <p className="mt-2 text-sm text-gray-600">Conheça as diretrizes, os eixos e os grupos que fazem a associação acontecer.</p></div>
        <Link to="/projetos" className="rounded-lg border px-3 py-2 text-sm text-teal-700">Ver projetos →</Link>
      </header>
      <OrganizationFilter value={filter} onChange={changeFilter} sections={groups.map((group) => group.section.id)} />
      {cmsError && <p role="status" className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-900">{cmsError}</p>}
      {focusedGroup && <button type="button" onClick={() => changeFilter("all")} className="mb-4 text-sm text-teal-700 underline">Mostrar todos os grupos</button>}
      <p className="mb-4 text-sm text-gray-500">{visible.length} grupo(s) nesta seleção</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {visible.map((group) => {
          const projects = catalog.projects.filter((project) => project.workgroupId === group.cmsGroup?.documentId);
          return (
            <article key={group.firebaseKey} className="rounded-xl border border-l-4 bg-white p-5" style={{ borderLeftColor: group.section.color }}>
              <div className="flex items-start gap-3">
                {group.iconUrl && <img src={group.iconUrl} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-lg object-cover"
                  onError={(event) => { event.currentTarget.hidden = true; }} />}
                <div className="min-w-0"><h2 className="text-lg font-semibold">{getWorkgroupEmoji(group)} {group.title || group.name}</h2>
                  {!!group.memberCount && <p className="text-xs text-gray-500 mt-1">{group.memberCount} membros</p>}</div>
              </div>
              <div className="my-3"><OrganizationBadge sectionId={group.section.id} /></div>
              {group.description && <p className="text-sm text-gray-700 whitespace-pre-line break-words">{group.description}</p>}
              {!cmsError && <div className="mt-4 border-t pt-3">
                <h3 className="text-sm font-semibold">Projetos associados</h3>
                {projects.length ? <ul className="mt-2 space-y-1 text-sm">
                  {projects.slice(0, 3).map((project) => <li key={project.documentId}>
                    <Link className="text-teal-700 hover:underline" to={`/projetos?projeto=${encodeURIComponent(project.documentId)}`}>{project.name}</Link>
                  </li>)}
                </ul> : <p className="mt-1 text-xs text-gray-500">
                  {group.cmsGroup ? "Nenhum projeto associado a este GT no Strapi." : "Este grupo ainda precisa ser vinculado ao cadastro do Strapi na gestão."}
                </p>}
                {group.cmsGroup && <Link className="mt-2 inline-block text-sm text-teal-700 underline"
                  to={`/projetos?grupo=${encodeURIComponent(group.cmsGroup.documentId)}`}>Ver projetos do GT ({projects.length}) →</Link>}
              </div>}
              {group.inviteLink && <a href={group.inviteLink} target="_blank" rel="noreferrer"
                className="mt-4 inline-block rounded-lg bg-teal-600 px-4 py-2 text-sm text-white">Entrar no grupo ↗</a>}
            </article>
          );
        })}
      </div>
      {!visible.length && <p className="rounded-xl border border-dashed p-8 text-center text-gray-500">Nenhum grupo nesta seleção. Experimente outro filtro.</p>}
    </main>
  );
}
