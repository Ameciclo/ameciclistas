import { json, type ActionFunctionArgs, type LoaderFunctionArgs } from "@remix-run/node";
import { Link, useFetcher, useLoaderData } from "@remix-run/react";
import { useEffect, useState } from "react";
import { canUpdateStrapiProjects, getStrapiCatalog, updateStrapiProjectWorkgroup } from "~/api/cms.server";
import { getWorkgroups } from "~/api/firebaseConnection.server";
import { getProjectEditor } from "~/api/organizationAuth.server";
import { currentCmsWorkgroups, presentCmsWorkgroups, type CmsCatalog, type CmsProject, type CmsWorkgroup } from "~/utils/cmsCatalog";

const headers = { "Cache-Control": "private, no-store" };

async function loadManagementCatalog() {
  const [catalog, groups] = await Promise.all([
    getStrapiCatalog(),
    getWorkgroups(),
  ]);
  return { ...catalog, workgroups: presentCmsWorkgroups(currentCmsWorkgroups(catalog.workgroups, groups), groups) };
}

export async function loader({ request }: LoaderFunctionArgs) {
  if (!await getProjectEditor(request)) return json({ authorized: false as const }, { headers });
  try {
    return json({ authorized: true as const, catalog: await loadManagementCatalog(), writeEnabled: canUpdateStrapiProjects() }, { headers });
  } catch {
    return json({ authorized: true as const, error: "Não foi possível carregar os projetos do Strapi." }, { headers });
  }
}

export async function action({ request }: ActionFunctionArgs) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Origem inválida." }, { status: 403, headers });
  const form = await request.formData();
  const editor = await getProjectEditor(request, String(form.get("telegramInitData") || ""));
  if (!editor) return json({ error: "Somente a coordenação de projetos ou da Ameciclo pode gerenciar projetos." }, { status: 403, headers });
  const intent = form.get("intent");
  if (intent === "load") {
    try {
      return json({ catalog: await loadManagementCatalog(), writeEnabled: canUpdateStrapiProjects() }, { headers });
    } catch {
      return json({ error: "Não foi possível carregar os projetos do Strapi." }, { status: 502, headers });
    }
  }
  if (intent !== "associate") return json({ error: "Ação inválida." }, { status: 400, headers });
  if (!canUpdateStrapiProjects()) return json({ error: "Configure STRAPI_API_TOKEN no servidor para editar associações." }, { status: 503, headers });
  const projectId = String(form.get("projectId") || "");
  const workgroupId = String(form.get("workgroupId") || "");
  const expected = form.get("expectedWorkgroupId");
  if (!projectId || typeof expected !== "string") return json({ error: "Projeto ou versão da associação não informados." }, { status: 400, headers });
  try {
    const catalog = await getStrapiCatalog(true);
    const project = catalog.projects.find((item) => item.documentId === projectId);
    if (!project) return json({ error: "Projeto não encontrado no Strapi." }, { status: 404, headers });
    if (workgroupId && !catalog.workgroups.some((item) => item.documentId === workgroupId)) {
      return json({ error: "GT não encontrado no Strapi." }, { status: 400, headers });
    }
    if (workgroupId) {
      const localGroups = await getWorkgroups();
      if (!currentCmsWorkgroups(catalog.workgroups, localGroups).some((item) => item.documentId === workgroupId)) {
        return json({ error: "Este grupo não faz parte dos GTs atuais. Atualize os vínculos na gestão de grupos." }, { status: 400, headers });
      }
    }
    if ((project.workgroupId || "") !== expected) {
      return json({ error: "A associação mudou no Strapi. Recarregue a página antes de salvar." }, { status: 409, headers });
    }
    await updateStrapiProjectWorkgroup(projectId, workgroupId || null);
    return json({ success: true, projectId, workgroupId: workgroupId || null }, { headers });
  } catch (error) {
    console.error("[Projetos] Falha ao editar associação", error);
    return json({ error: error instanceof Error ? error.message : "Não foi possível salvar a associação." }, { status: 502, headers });
  }
}

type DisplayWorkgroup = CmsWorkgroup & { emoji: string };
type ManagementData = { catalog?: Omit<CmsCatalog, "workgroups"> & { workgroups: DisplayWorkgroup[] }; writeEnabled?: boolean; error?: string };

export default function GestaoProjetos() {
  const initial = useLoaderData<typeof loader>();
  const auth = useFetcher<ManagementData>();
  const [data, setData] = useState<ManagementData>(initial.authorized ? initial : {});
  const [checking, setChecking] = useState(!initial.authorized);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "unassigned" | "assigned">("all");
  const [selectedProject, setSelectedProject] = useState("");

  useEffect(() => {
    if (initial.authorized) return;
    const initData = window.Telegram?.WebApp?.initData;
    if (initData) auth.submit({ intent: "load", telegramInitData: initData }, { method: "post" });
    else setChecking(false);
    // Authenticate once on entry; later edits independently verify the signed initData.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (auth.data) {
      setData(auth.data);
      setChecking(false);
    }
  }, [auth.data]);

  const updateProject = (projectId: string, workgroupId: string | null) => {
    setData((current) => current.catalog ? {
      ...current, catalog: { ...current.catalog, projects: current.catalog.projects.map((project) =>
        project.documentId === projectId ? { ...project, workgroupId } : project) },
    } : current);
  };
  const catalog = data.catalog;
  const projects = (catalog?.projects || []).filter((project) => {
    const search = `${project.name} ${project.description}`.toLocaleLowerCase("pt-BR");
    return search.includes(query.trim().toLocaleLowerCase("pt-BR")) &&
      (filter === "all" || (filter === "assigned" ? !!project.workgroupId : !project.workgroupId));
  }).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const activeProject = catalog?.projects.find((project) => project.documentId === selectedProject);
  const unassigned = catalog?.projects.filter((project) => !project.workgroupId).length || 0;

  return <main className="mx-auto max-w-4xl px-4 py-6">
    <Link to="/projetos" className="text-sm text-teal-700 hover:underline">← Voltar aos projetos</Link>
    <h1 className="my-6 text-2xl">Gestão de projetos</h1>
    {checking ? <p>Verificando acesso…</p> : data.catalog ? <>
      <p className="mb-4 text-sm text-gray-600">Escolha um projeto e indique seu GT responsável. As alterações são salvas no Strapi.</p>
      {!data.writeEnabled && <p role="alert" className="mb-4 rounded bg-amber-50 p-3 text-amber-900">Configure STRAPI_API_TOKEN no servidor para editar associações.</p>}
      <div className="mb-5 rounded-xl border bg-white p-4">
        <label className="block text-sm font-medium">Buscar projeto
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="Nome ou descrição…" className="mt-1 w-full rounded-lg border p-2 font-normal" />
        </label>
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Filtrar projetos">
          {([
            ["all", `Todos (${data.catalog.projects.length})`],
            ["unassigned", `Sem GT (${unassigned})`],
            ["assigned", `Com GT (${data.catalog.projects.length - unassigned})`],
          ] as const).map(([value, label]) =>
            <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
              className={`rounded-full border px-3 py-1.5 text-sm ${filter === value ? "border-teal-700 bg-teal-50 font-semibold text-teal-800" : "border-gray-300 text-gray-600 hover:bg-gray-50"}`}>
              {label}
            </button>)}
        </div>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <section aria-label="Projetos" className="space-y-2">
          <p className="text-xs text-gray-500">{projects.length} projeto(s) nesta seleção</p>
          {projects.map((project) => {
            const group = data.catalog!.workgroups.find((item) => item.documentId === project.workgroupId);
            const active = selectedProject === project.documentId;
            return <button type="button" key={project.documentId} aria-pressed={active} onClick={() => setSelectedProject(project.documentId)}
              className={`block w-full rounded-xl border p-4 text-left transition ${active ? "border-teal-600 bg-teal-50 ring-1 ring-teal-600" : "bg-white hover:border-teal-400"}`}>
              <span className="block font-semibold">{project.name}</span>
              <span className={`mt-1 inline-block text-sm ${group ? "text-teal-700" : "text-amber-700"}`}>
                {group ? `GT: ${group.emoji} ${group.name}` : project.workgroupId ? "Grupo antigo ou sem correspondência atual" : "Sem GT associado"}
              </span>
            </button>;
          })}
          {!projects.length && <p className="rounded-xl border border-dashed p-5 text-sm text-gray-500">Nenhum projeto encontrado.</p>}
        </section>
        <section aria-label="Associação do projeto" className="md:sticky md:top-4">
          {activeProject ? <ProjectAssociation key={activeProject.documentId} project={activeProject} workgroups={data.catalog.workgroups}
            enabled={!!data.writeEnabled} onSaved={updateProject} /> :
            <p className="rounded-xl border border-dashed bg-gray-50 p-6 text-sm text-gray-600">Selecione um projeto na lista para definir o GT responsável.</p>}
        </section>
      </div>
    </> : <p role="alert" className="rounded bg-amber-50 p-4 text-amber-900">{data.error || "Acesso restrito à coordenação de projetos e à coordenação da Ameciclo."}</p>}
  </main>;
}

function ProjectAssociation({ project, workgroups, enabled, onSaved }: {
  project: CmsProject; workgroups: DisplayWorkgroup[]; enabled: boolean;
  onSaved: (projectId: string, workgroupId: string | null) => void;
}) {
  const fetcher = useFetcher<{ error?: string; success?: boolean; projectId?: string; workgroupId?: string | null }>();
  const [selected, setSelected] = useState(project.workgroupId || "");
  const busy = fetcher.state !== "idle";
  useEffect(() => { setSelected(project.workgroupId || ""); }, [project.workgroupId]);
  useEffect(() => {
    if (fetcher.data?.success && fetcher.data.projectId) {
      onSaved(fetcher.data.projectId, fetcher.data.workgroupId || null);
    }
    // React only to a completed save, not to parent callback identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.data]);
  const currentGroup = workgroups.find((group) => group.documentId === project.workgroupId);
  return <fetcher.Form method="post" className="rounded-xl border bg-white p-5 shadow-sm" onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const initData = window.Telegram?.WebApp?.initData;
    if (initData) data.set("telegramInitData", initData);
    fetcher.submit(data, { method: "post" });
  }}>
    <p className="text-xs font-medium uppercase tracking-wide text-teal-700">Projeto selecionado</p>
    <h2 className="mt-1 text-lg font-semibold">{project.name}</h2>
    <p className="mb-5 mt-1 text-sm text-gray-600">GT atual: {currentGroup ? `${currentGroup.emoji} ${currentGroup.name}` : project.workgroupId ? "grupo antigo ou sem correspondência atual; escolha um GT para substituir" : "nenhum"}</p>
    <input type="hidden" name="intent" value="associate" />
    <input type="hidden" name="projectId" value={project.documentId} />
    <input type="hidden" name="expectedWorkgroupId" value={project.workgroupId || ""} />
    <input type="hidden" name="workgroupId" value={selected} />
    <fieldset disabled={!enabled || busy}>
      <legend className="mb-2 text-sm font-medium">Escolha o GT responsável</legend>
      <div className="flex flex-wrap gap-2">
        {[{ documentId: "", name: "Sem GT", emoji: "" }, ...workgroups].map((group) =>
          <button key={group.documentId} type="button" aria-pressed={selected === group.documentId}
            onClick={() => setSelected(group.documentId)}
            className={`rounded-full border px-3 py-2 text-sm disabled:opacity-50 ${selected === group.documentId ? "border-teal-700 bg-teal-50 font-semibold text-teal-800 ring-1 ring-teal-700" : "border-gray-300 text-gray-700 hover:bg-gray-50"}`}>
            {selected === group.documentId ? "✓ " : ""}{group.emoji && `${group.emoji} `}{group.name}
          </button>)}
      </div>
    </fieldset>
    <button type="submit" disabled={!enabled || busy || selected === (project.workgroupId || "")}
      className="mt-3 rounded bg-teal-600 px-3 py-2 text-sm text-white disabled:opacity-40">
      {busy ? "Salvando…" : "Salvar associação"}
    </button>
    {fetcher.data?.error && <p role="alert" className="mt-2 text-sm text-red-700">{fetcher.data.error}</p>}
    {fetcher.data?.success && <p role="status" className="mt-2 text-sm text-teal-700">Associação salva no Strapi.</p>}
  </fetcher.Form>;
}
