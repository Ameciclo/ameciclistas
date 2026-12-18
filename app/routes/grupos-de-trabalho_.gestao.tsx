import { json, redirect, type ActionFunctionArgs } from "@remix-run/node";
import { Link, useLoaderData, useFetcher, useSearchParams, type ShouldRevalidateFunction } from "@remix-run/react";
import { UserCategory, type FirebaseWorkgroup } from "~/utils/types";
import { requireAuth } from "~/utils/authMiddleware";
import { getWorkgroups, updateWorkgroupMeta } from "~/api/firebaseConnection.server";
import { BackButton } from "~/components/Forms/Buttons";
import FormTitle from "~/components/Forms/FormTitle";
import { useEffect, useRef, useState } from "react";
import { getWorkgroupEmoji, isWorkgroupEmoji, suggestWorkgroupEmoji } from "~/utils/workgroupPresentation";
import { loadOrganizationData } from "~/api/organization.server";
import { getStrapiCatalog } from "~/api/cms.server";
import { getOrganizationEditor } from "~/api/organizationAuth.server";
import { OrganizationBadge, OrganizationFilter } from "~/components/OrganizationFilter";
import { ORGANIZATION_SECTIONS, getOrganizationSection, isOrganizationFilterNavigation, isOrganizationSection, matchesOrganization, organizationFilter, type OrganizationFilter as Filter } from "~/utils/organization";
import { matchCmsWorkgroup, type CmsCatalog } from "~/utils/cmsCatalog";

export const loader = requireAuth(UserCategory.AMECICLO_COORDINATORS)(
  async () => {
    return json(await loadOrganizationData(), { headers: { "Cache-Control": "private, no-store" } });
  }
);
export const shouldRevalidate: ShouldRevalidateFunction = ({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }) =>
  !formMethod && isOrganizationFilterNavigation(currentUrl, nextUrl) ? false : defaultShouldRevalidate;

const sanitizeLabel = (label: string) =>
  label.trim().replace(/[.#$/[\]]/g, "").toLowerCase();

function parseLabels(raw: FormDataEntryValue | null): Record<string, boolean> | null {
  if (typeof raw !== "string") return null;

  const labels = raw
    .split(",")
    .map(sanitizeLabel)
    .filter(Boolean);

  if (labels.length === 0) return null;

  return Object.fromEntries(labels.map((label) => [label, true]));
}

export async function action({ request }: ActionFunctionArgs) {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Origem inválida" }, { status: 403 });
  const formData = await request.formData();
  const editor = await getOrganizationEditor(request, String(formData.get("telegramInitData") || ""));
  if (!editor) {
    return json({ error: "Sem permissão" }, { status: 403 });
  }

  if (formData.get("action") !== "atualizar_meta") {
    return json({ error: "Ação não reconhecida" }, { status: 400 });
  }

  const workgroupKey = formData.get("workgroupKey") as string;
  if (!workgroupKey) {
    return json({ error: "Grupo não informado" }, { status: 400 });
  }
  const emoji = formData.get("emoji");
  if (emoji !== null && (typeof emoji !== "string" || !isWorkgroupEmoji(emoji))) {
    return json({ error: "Informe um único emoji para identificar o grupo." }, { status: 400 });
  }
  const organizationSection = formData.get("organizationSection");
  const strapiWorkgroupId = formData.get("strapiWorkgroupId");
  if (organizationSection !== null && (typeof organizationSection !== "string" || !isOrganizationSection(organizationSection))) {
    return json({ error: "Posição na estrutura inválida." }, { status: 400 });
  }
  if (strapiWorkgroupId !== null && typeof strapiWorkgroupId !== "string") {
    return json({ error: "Vínculo com o Strapi inválido." }, { status: 400 });
  }

  try {
    const groups: FirebaseWorkgroup[] = await getWorkgroups();
    if (!groups.some((group) => group.firebaseKey === workgroupKey)) {
      return json({ error: "Grupo não encontrado" }, { status: 404 });
    }
    if (strapiWorkgroupId) {
      const catalog = await getStrapiCatalog();
      if (!catalog.workgroups.some((group) => group.documentId === strapiWorkgroupId)) {
        return json({ error: "O grupo selecionado não existe no catálogo do Strapi." }, { status: 400 });
      }
      if (groups.some((group) => group.firebaseKey !== workgroupKey && group.strapiWorkgroupId === strapiWorkgroupId)) {
        return json({ error: "Este cadastro do Strapi já está vinculado a outro grupo. Revise o vínculo antes de trocar." }, { status: 409 });
      }
    }
    await updateWorkgroupMeta(workgroupKey, {
      inviteLink: (formData.get("inviteLink") as string) || "",
      folderUrl: (formData.get("folderUrl") as string) || "",
      folderId: (formData.get("folderId") as string) || "",
      labels: parseLabels(formData.get("labels")),
      ...(typeof emoji === "string" ? { emoji: emoji.trim() } : {}),
      ...(typeof organizationSection === "string" ? { organizationSection } : {}),
      ...(typeof strapiWorkgroupId === "string" ? { strapiWorkgroupId: strapiWorkgroupId || null } : {}),
      lastMetaUpdate: new Date().toISOString(),
    });

    return redirect("/sucesso/workgroup-atualizado");
  } catch (error: any) {
    console.error("Erro ao atualizar grupo de trabalho:", error);
    return json({ error: error.message }, { status: 500 });
  }
}

export default function GruposTrabalhoGestao() {
  const { workgroups, catalog, cmsError } = useLoaderData<{
    workgroups: FirebaseWorkgroup[]; catalog: CmsCatalog; cmsError: string | null;
  }>();
  const fetcher = useFetcher<{ error?: string }>();
  const [params, setParams] = useSearchParams();
  const filter = organizationFilter(params.get("estrutura"));
  const [selectedKey, setSelectedKey] = useState("");
  const selectedGroup = workgroups.find((group: FirebaseWorkgroup) => group.firebaseKey === selectedKey);
  const saving = fetcher.state !== "idle";
  const sectionOf = (group: FirebaseWorkgroup) =>
    getOrganizationSection(group, matchCmsWorkgroup(group, catalog.workgroups)?.directive);
  const visibleGroups = workgroups.filter((group) => matchesOrganization(sectionOf(group).id, filter));

  function changeFilter(value: Filter) {
    if (selectedGroup && !matchesOrganization(sectionOf(selectedGroup).id, value)) setSelectedKey("");
    const next = new URLSearchParams(params);
    if (value === "all") next.delete("estrutura"); else next.set("estrutura", value);
    setParams(next, { preventScrollReset: true });
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <BackButton />
      <FormTitle>👥 Gestão de Grupos de Trabalho</FormTitle>
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link to="/grupos-de-trabalho" className="text-teal-700 underline">Ver página dos grupos</Link>
        <Link to="/projetos" className="text-teal-700 underline">Ver projetos e associações</Link>
      </div>
      <p className="text-sm text-gray-600 mb-6">
        Edite o emoji, o link de convite, a pasta de trabalho e as labels de cada grupo.
        Labels conhecidas: <strong>oculto</strong> (não aparece na listagem geral),{" "}
        <strong>financeiro</strong> (grupo usado pela função financeira).
      </p>

      <OrganizationFilter value={filter} onChange={changeFilter} sections={workgroups.map((group) => sectionOf(group).id)} disabled={saving} />
      {cmsError && <p role="status" className="mb-6 bg-amber-50 p-3 text-sm text-amber-900 rounded-lg">{cmsError}</p>}

      {fetcher.data?.error && fetcher.formData?.get("workgroupKey") === selectedKey && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{fetcher.data.error}</p>
      )}

      <section aria-labelledby="workgroup-picker-title" className="mb-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="workgroup-picker-title" className="text-base font-bold">Escolha o grupo de trabalho</h2>
          {workgroups.length > 0 && (
            <span className="text-sm text-gray-500">{visibleGroups.length} de {workgroups.length} grupos</span>
          )}
        </div>
        {visibleGroups.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {visibleGroups.map((group: FirebaseWorkgroup) => {
              const section = sectionOf(group);
              const selected = group.firebaseKey === selectedKey;
              return (
                <button
                  key={group.firebaseKey}
                  type="button"
                  aria-pressed={selected}
                  disabled={saving}
                  title={group.title || group.name}
                  onClick={() => setSelectedKey(selected ? "" : group.firebaseKey)}
                  className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-2 text-sm font-medium transition disabled:opacity-50 ${selected ? "shadow-sm ring-2 ring-teal-700 ring-offset-2" : "hover:shadow-sm"}`}
                  style={{ borderColor: section.color, color: section.color, background: selected ? section.background : "#fff" }}
                >
                  <span aria-hidden="true">{getWorkgroupEmoji(group)}</span>
                  <span>{group.name || group.title}</span>
                  {group.labels?.oculto && <span className="text-[10px] font-semibold uppercase opacity-70">oculto</span>}
                </button>
              );
            })}
          </div>
        ) : workgroups.length > 0 ? (
          <p className="rounded-xl border border-dashed bg-white p-6 text-center text-sm text-gray-500">
            Nenhum grupo nesta seleção. Ajuste o filtro da estrutura.
          </p>
        ) : (
          <p className="text-sm text-gray-500">Nenhum grupo cadastrado.</p>
        )}
      </section>

      {selectedGroup ? (() => {
        const group = selectedGroup;
        const labels = Object.keys(group.labels || {});
        const cmsGroup = matchCmsWorkgroup(group, catalog.workgroups);
        const section = sectionOf(group);

        return (
          <fetcher.Form
            key={group.firebaseKey}
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const initData = window.Telegram?.WebApp?.initData;
              if (initData) data.set("telegramInitData", initData);
              fetcher.submit(data, { method: "post" });
            }}
            className="overflow-hidden rounded-xl border border-t-4 bg-white"
            style={{ borderTopColor: section.color }}
          >
            <input type="hidden" name="action" value="atualizar_meta" />
            <input type="hidden" name="workgroupKey" value={group.firebaseKey} />

            <header className="flex flex-wrap items-start justify-between gap-3 border-b p-5">
              <div className="min-w-0">
                <h3 className="text-lg font-bold">
                  {getWorkgroupEmoji(group)} {group.title || group.name}
                </h3>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <OrganizationBadge sectionId={section.id} />
                  {group.labels?.oculto && (
                    <span className="rounded-full bg-gray-500 px-2 py-0.5 text-xs text-white">oculto</span>
                  )}
                </div>
              </div>
              {group.memberCount ? (
                <span className="shrink-0 text-sm text-gray-500">{group.memberCount} membros</span>
              ) : null}
            </header>

            <section aria-label="Estrutura e Strapi" className="grid gap-4 border-b p-5 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-medium">
                  Posição na estrutura da Ameciclo
                  <select name="organizationSection" defaultValue={section.id} className="mt-1 w-full rounded-lg border bg-white p-2 font-normal">
                    {ORGANIZATION_SECTIONS.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.kind}</option>)}
                  </select>
                </label>
                <p className="mt-1 text-xs text-gray-500">
                  {group.organizationSection ? "Classificação definida na gestão." : "Sugestão baseada no organograma. Confirme ou ajuste ao salvar."}
                </p>
              </div>

              {!cmsError && (
                <div>
                  <label className="block text-sm font-medium">
                    Cadastro correspondente no Strapi
                    <select name="strapiWorkgroupId" defaultValue={cmsGroup?.documentId || ""} className="mt-1 w-full rounded-lg border bg-white p-2 font-normal">
                      <option value="">Sem vínculo</option>
                      {catalog.workgroups.map((item) => <option key={item.documentId} value={item.documentId}>{item.name}</option>)}
                    </select>
                  </label>
                  <p className="mt-1 text-xs text-gray-500">Esse vínculo conecta o grupo do Telegram aos projetos do Strapi. Não copia nem altera os projetos.</p>
                  {group.strapiWorkgroupId === undefined && cmsGroup && (
                    <p className="mt-1 text-xs text-amber-800">Correspondência sugerida pelo nome; confirme ao salvar.</p>
                  )}
                  {cmsGroup && (
                    <Link to={`/projetos?grupo=${encodeURIComponent(cmsGroup.documentId)}`} className="mt-2 inline-block text-sm text-teal-700 underline">
                      Ver projetos associados ({catalog.projects.filter((project) => project.workgroupId === cmsGroup.documentId).length}) →
                    </Link>
                  )}
                </div>
              )}
            </section>

            <div className="border-b p-5">
              <TelegramGroupReference group={group} />
            </div>

            <section aria-label="Configurações do grupo" className="p-5">
              <h4 className="mb-4 text-base font-bold">Configurações do grupo</h4>
              <div className="grid gap-4 sm:grid-cols-2">
                <WorkgroupEmojiField group={group} />
                <label className="block text-sm font-medium">
                  Link de convite (inviteLink)
                  <input
                    type="url"
                    name="inviteLink"
                    defaultValue={group.inviteLink || ""}
                    placeholder="https://t.me/+..."
                    className="mt-1 w-full rounded-lg border p-2 font-normal"
                  />
                </label>
                <label className="block text-sm font-medium">
                  Pasta de Trabalho (folderUrl)
                  <input
                    type="url"
                    name="folderUrl"
                    defaultValue={group.folderUrl || ""}
                    placeholder="https://drive.google.com/..."
                    className="mt-1 w-full rounded-lg border p-2 font-normal"
                  />
                </label>
                <label className="block text-sm font-medium">
                  ID da Pasta (folderId)
                  <input
                    type="text"
                    name="folderId"
                    defaultValue={group.folderId || ""}
                    className="mt-1 w-full rounded-lg border p-2 font-normal"
                  />
                </label>
                <label className="block text-sm font-medium sm:col-span-2">
                  Labels (separadas por vírgula)
                  <input
                    type="text"
                    name="labels"
                    defaultValue={labels.join(", ")}
                    placeholder="oculto, financeiro"
                    className="mt-1 w-full rounded-lg border p-2 font-normal"
                  />
                </label>
              </div>
            </section>

            <footer className="flex justify-end border-t bg-gray-50 p-4">
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-teal-600 px-5 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? "Salvando…" : "Salvar configurações"}
              </button>
            </footer>
          </fetcher.Form>
        );
      })() : workgroups.length > 0 && (
        <p className="rounded-xl border border-dashed bg-white p-8 text-center text-gray-500">
          Selecione um grupo acima para editar suas configurações.
        </p>
      )}
    </main>
  );
}

function TelegramGroupReference({ group }: { group: FirebaseWorkgroup }) {
  const [imageFailed, setImageFailed] = useState(false);
  return (
    <section aria-label="Informações do grupo no Telegram">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h4 className="text-base font-bold">Informações do Telegram</h4>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">somente leitura</span>
      </div>
      <div className="grid gap-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
        <div>
          <p className="mb-2 text-sm font-medium">Imagem do grupo</p>
          {group.iconUrl && !imageFailed ? (
            <div className="flex items-center gap-3">
              <img src={group.iconUrl} alt={`Imagem de ${group.title || group.name}`}
                onError={() => setImageFailed(true)} className="h-16 w-16 rounded-lg object-cover" loading="lazy" />
              <a href={group.iconUrl} download="imagem-do-grupo.jpg"
                className="text-sm text-teal-700 underline">Baixar imagem</a>
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              {imageFailed ? "Imagem sincronizada indisponível. O link pode ter expirado; aguarde a próxima sincronização do bot." : "Nenhuma imagem sincronizada."}
            </p>
          )}
        </div>
        <label htmlFor="telegram-group-description" className="block min-w-0 text-sm font-medium">
          Descrição do GT
          <textarea id="telegram-group-description" readOnly value={group.description || ""}
            rows={4} placeholder="Nenhuma descrição sincronizada."
            className="mt-1 w-full rounded-lg border bg-gray-50 p-2 text-sm" />
        </label>
      </div>
      <p className="mt-3 text-xs text-gray-500">
        Você pode selecionar e copiar a descrição ou baixar a imagem quando disponível.
        Para alterá-las, edite o próprio grupo no Telegram e aguarde a sincronização do bot.
      </p>
    </section>
  );
}

function WorkgroupEmojiField({ group }: { group: FirebaseWorkgroup }) {
  const suggestion = suggestWorkgroupEmoji(group);
  const [emoji, setEmoji] = useState(getWorkgroupEmoji(group));
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.setCustomValidity(isWorkgroupEmoji(emoji) ? "" : "Informe um único emoji.");
  }, [emoji]);
  return (
    <div>
      <label htmlFor="workgroup-emoji" className="block text-sm font-medium">Emoji do grupo</label>
      <div className="mt-1 flex items-center gap-2">
        <input ref={input} id="workgroup-emoji" name="emoji" value={emoji} required maxLength={32}
          onChange={(event) => setEmoji(event.target.value)}
          className="w-16 shrink-0 rounded-lg border p-2 text-center text-2xl" />
        <button type="button" onClick={() => setEmoji(suggestion)}
          className="rounded-lg border px-3 py-2 text-sm text-teal-700 hover:bg-gray-50">Usar sugestão {suggestion}</button>
      </div>
      <p className="mt-1 text-xs text-gray-500">Sugestão para este GT: {suggestion}. Você pode escolher outro emoji.</p>
    </div>
  );
}
