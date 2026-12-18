import { json, type LoaderFunctionArgs } from "@remix-run/node";
import { Link, useFetcher, useLoaderData } from "@remix-run/react";
import { useEffect, useRef, useState } from "react";
import { getDriveUser } from "~/api/driveAuth.server";
import type { FirebaseWorkgroup } from "~/utils/types";
import { getWorkgroups } from "~/api/firebaseConnection.server";
import db from "~/api/firebaseAdmin.server";
import { FolderNavigator, type FolderSelection } from "~/components/GoogleDrive/FolderNavigator";
import { resolveDriveGroup } from "~/utils/driveFolders";
import type { DrivePendingItem } from "~/utils/drivePending";
import { getWorkgroupEmoji, getWorkgroupIconPath } from "~/utils/workgroupPresentation";

export async function loader({ request }: LoaderFunctionArgs) {
  const user = await getDriveUser(request);
  const allGroups: FirebaseWorkgroup[] = user ? await getWorkgroups() : [];
  const groups = allGroups.filter((group) => group.folderId && !group.labels?.oculto)
    .sort((a, b) => (a.title || a.name).localeCompare(b.title || b.name, "pt-BR"))
    .map((group) => ({ ...group, iconUrl: getWorkgroupIconPath(group) }));
  const snapshot = user ? await db.ref("drive_pending_moves").orderByChild("createdBy").equalTo(user.userId).once("value") : null;
  const pending = (Object.values(snapshot?.val() || {}) as DrivePendingItem[])
    .filter((item) => item.status === "created")
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  const params = new URL(request.url).searchParams;
  return json({
    groups, pending, authenticationRequired: !user,
    preselect: {
      group: params.get("group") || "",
      documentId: params.get("documentId") || "",
      documentTitle: params.get("documentTitle") || "",
      move: params.get("mode") === "select" || !!params.get("documentId"),
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}

type ActionResult = {
  authenticated?: boolean;
  error?: string;
  warning?: string;
  ok?: boolean;
  file?: { id: string; name: string; url: string };
  folder?: { id: string; name: string; webViewLink?: string };
  moved?: { id: string; name: string; url: string };
  resolved?: { id: string };
};
type Tab = "criar" | "pendencias" | "mover";
const TYPES = [
  { id: "pasta", label: "Pasta", icon: "📁" },
  { id: "documento", label: "Documento", icon: "📄" },
  { id: "planilha", label: "Planilha", icon: "📊" },
  { id: "apresentacao", label: "Apresentação", icon: "📽️" },
  { id: "formulario", label: "Formulário", icon: "📝" },
] as const;

export default function GoogleDrivePage() {
  const { groups, pending, preselect, authenticationRequired } = useLoaderData<typeof loader>();
  const action = useFetcher<ActionResult>();
  const authAttempted = useRef(false);
  const initialGroup = resolveDriveGroup(groups, preselect.group)?.firebaseKey || "";
  const [tab, setTab] = useState<Tab>(preselect.move ? "mover" : "criar");
  const [createGroupKey, setCreateGroupKey] = useState(initialGroup);
  const [moveGroupKey, setMoveGroupKey] = useState(initialGroup);
  const [title, setTitle] = useState("");
  const [documentId, setDocumentId] = useState(preselect.documentId);
  const [documentTitle, setDocumentTitle] = useState(preselect.documentTitle);
  const [destination, setDestination] = useState<FolderSelection | null>(null);
  const createGroup = groups.find((group) => group.firebaseKey === createGroupKey);
  const moveGroup = groups.find((group) => group.firebaseKey === moveGroupKey);
  const busy = action.state !== "idle";
  const result = action.data;
  const saved = result?.file || result?.folder;
  const destinationPath = destination?.breadcrumb.map((folder) => folder.name).join(" / ");

  useEffect(() => {
    const initData = window.Telegram?.WebApp?.initData;
    if (authenticationRequired && initData && !authAttempted.current) {
      authAttempted.current = true;
      action.submit({ intent: "authenticate-telegram", telegramInitData: initData },
        { method: "post", action: "/api/google-drive/actions" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticationRequired]);

  useEffect(() => {
    // The first Mini App SSR request contains no signed identity; retain deep-link context after authentication.
    if (initialGroup) {
      setCreateGroupKey(initialGroup);
      setMoveGroupKey(initialGroup);
    }
  }, [initialGroup]);

  useEffect(() => {
    if (action.data?.ok && (action.data.file || action.data.folder)) setTitle("");
  }, [action.data]);

  function submit(payload: Record<string, string>) {
    action.submit(payload, { method: "post", action: "/api/google-drive/actions" });
  }

  function create(type: string) {
    if (!createGroup || !title.trim() || busy) return;
    submit({
      intent: type === "pasta" ? "create-folder" : "create-file",
      title: title.trim(), name: title.trim(), fileType: type,
      workgroupId: createGroup.firebaseKey,
      parentFolderId: createGroup.folderId!,
      destinationFolderId: createGroup.folderId!,
    });
  }

  function choosePending(item: DrivePendingItem) {
    setDocumentId(item.documentId);
    setDocumentTitle(item.title);
    const group = resolveDriveGroup(groups, item.workgroupId || item.destinationFolderId || "");
    setMoveGroupKey(group?.firebaseKey || "");
    setDestination(null);
    setTab("mover");
  }

  function groupSelect(value: string, change: (value: string) => void, id: string) {
    return (
      <div>
        <label htmlFor={id} className="block text-sm font-medium mb-2">
          {id === "create-group" ? "Grupo de trabalho" : "2. Grupo e pasta de destino"}
        </label>
        <select id={id} value={value} disabled={busy} onChange={(event) => change(event.target.value)}
          className="w-full border rounded-lg bg-white p-3">
          <option value="">Selecione…</option>
          {groups.map((group) => <option key={group.firebaseKey} value={group.firebaseKey}>{getWorkgroupEmoji(group)} {group.title || group.name}</option>)}
        </select>
      </div>
    );
  }

  if (authenticationRequired) return (
    <main className="mx-auto max-w-xl p-6 space-y-4">
      <h1 className="text-2xl">Drive da Ameciclo</h1>
      <p role="status" className="text-sm text-gray-600">
        {busy ? "Validando sua identidade no Telegram…" : "Entre com uma conta Ameciclista para continuar."}
      </p>
      {result?.error && <p role="alert" className="text-sm text-red-700">{result.error}</p>}
      <Link to="/login" className="button-primary inline-block">Entrar no site</Link>
    </main>
  );

  return (
    <main className="mx-auto max-w-3xl px-4 py-6">
      <Link to="/" className="text-sm text-teal-700 hover:underline">← Menu principal</Link>
      <header className="my-6">
        <h1 className="text-2xl font-bold">Drive da Ameciclo</h1>
        <p className="mt-2 text-sm text-gray-600">Crie na conta institucional e organize os arquivos depois.</p>
      </header>

      <nav aria-label="Ações do Drive" className="flex gap-1 border-b mb-6">
        {([
          ["criar", "Criar"], ["pendencias", `Pendências (${pending.length})`], ["mover", "Mover arquivo"],
        ] as [Tab, string][]).map(([key, label]) => (
          <button key={key} type="button" disabled={busy} aria-current={tab === key ? "page" : undefined}
            onClick={() => setTab(key)}
            className={`px-3 py-3 text-sm border-b-2 ${tab === key ? "border-teal-600 text-teal-700 font-semibold" : "border-transparent text-gray-500"}`}>
            {label}
          </button>
        ))}
      </nav>

      {result?.error && <div role="alert" className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        {result.error}
        {/insufficient|sufficient permissions/i.test(result.error) && <p className="mt-2">
          A permissão do app não é a permissão do Drive. Verifique o acesso de edição da conta GOOGLE_SUBJECT à pasta.
        </p>}
      </div>}
      {result?.warning && <p role="alert" className="mb-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{result.warning}</p>}
      {result?.ok && <div role="status" className="mb-5 rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
        {saved ? <>Criado: <strong>{saved.name}</strong>. Disponível em Pendências.</> :
          result.moved ? <>Arquivo movido: <strong>{result.moved.name || result.moved.id}</strong>.</> :
            "Pasta raiz confirmada. Pendência concluída."}
      </div>}

      {tab === "criar" && (
        <section className="rounded-xl border border-gray-200 bg-white p-5 space-y-5">
          {groupSelect(createGroupKey, setCreateGroupKey, "create-group")}
          <div>
            <label htmlFor="drive-title" className="block text-sm font-medium mb-2">Título</label>
            <input id="drive-title" value={title} disabled={busy} maxLength={120}
              onChange={(event) => setTitle(event.target.value)} placeholder="Como vai se chamar?"
              className="w-full border rounded-lg p-3" />
          </div>
          <div>
            <p className="text-sm text-gray-600 mb-3">Clique no tipo para criar:</p>
            <div className="flex flex-wrap gap-2">
              {TYPES.map((type) => (
                <button key={type.id} type="button" disabled={busy || !createGroup || !title.trim()}
                  onClick={() => create(type.id)}
                  className="inline-flex items-center gap-2 rounded-lg border px-3 py-3 text-sm hover:border-teal-500 hover:bg-teal-50 disabled:opacity-40">
                  <span aria-hidden="true">{type.icon}</span>Criar {type.label.toLowerCase()}
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs text-gray-500">
            {createGroup ? `Será criado na raiz de ${createGroup.title || createGroup.name}. Depois, em Pendências, escolha uma subpasta ou confirme a raiz.` :
              "Selecione o grupo de trabalho para começar."}
          </p>
          {busy && <p role="status" className="text-sm text-teal-700">Criando…</p>}
        </section>
      )}

      {tab === "pendencias" && (
        <section>
          <h2 className="text-lg font-semibold">Onde guardar?</h2>
          <p className="mt-2 mb-4 text-sm text-gray-600">
            Escolha um item para definir a subpasta de destino ou confirme que ele deve ficar na raiz do GT.
          </p>
          {!pending.length ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-gray-500">Nenhuma pendência.</p> : (
            <ul className="space-y-3">
              {pending.map((item) => {
                const group = resolveDriveGroup(groups, item.workgroupId || item.destinationFolderId || "");
                return <li key={item.documentId} className="rounded-xl border bg-white p-4">
                  <button type="button" disabled={busy} onClick={() => choosePending(item)}
                    className="block text-left w-full font-medium text-teal-800 hover:underline break-words">{item.title}</button>
                  <p className="mt-1 text-xs text-gray-500">{group?.title || group?.name || "Grupo não identificado"}</p>
                  <div className="flex flex-wrap gap-3 mt-3 text-sm">
                    <button type="button" disabled={busy} onClick={() => choosePending(item)} className="text-teal-700 hover:underline">Escolher destino →</button>
                    <button type="button" disabled={busy || !group}
                      onClick={() => submit({ intent: "resolve-pending", documentId: item.documentId })}
                      className="text-gray-600 hover:underline disabled:opacity-40">Manter na raiz</button>
                    <a href={`https://drive.google.com/open?id=${encodeURIComponent(item.documentId)}`}
                      target="_blank" rel="noreferrer" aria-label={`Abrir ${item.title} no Drive`} title="Abrir no Drive" className="ml-auto">↗</a>
                  </div>
                </li>;
              })}
            </ul>
          )}
        </section>
      )}

      {tab === "mover" && (
        <section className="space-y-5">
          <div className="rounded-xl border bg-white p-5">
            <label htmlFor="move-document" className="block text-sm font-medium mb-2">1. ID do arquivo</label>
            <input id="move-document" value={documentId} disabled={busy}
              onChange={(event) => { setDocumentId(event.target.value); setDocumentTitle(""); }}
              placeholder="ID recebido do bot ou das pendências" className="w-full border rounded-lg p-3" />
            {documentTitle && <p className="mt-2 text-sm text-gray-600 break-words">{documentTitle}</p>}
          </div>
          {groupSelect(moveGroupKey, (key) => { setDestination(null); setMoveGroupKey(key); }, "move-group")}
          {moveGroup?.folderId && (
            <div className={busy ? "pointer-events-none opacity-60" : ""}>
              <FolderNavigator key={moveGroup.firebaseKey} workgroupId={moveGroup.firebaseKey}
                rootFolderId={moveGroup.folderId} rootLabel={moveGroup.title || moveGroup.name}
                onSelectFolder={setDestination} />
            </div>
          )}
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-4">
            <p className="text-sm text-teal-900"><strong>Destino:</strong> {destinationPath || "Selecione uma pasta acima."}</p>
            {destination && destination.id === moveGroup?.folderId && (
              <p className="mt-2 text-xs text-gray-600">Você está na raiz do GT. Para escolher uma subpasta, clique nela na lista acima.</p>
            )}
          </div>
          <button type="button" disabled={busy || !documentId.trim() || !destination || !moveGroup}
            onClick={() => destination && moveGroup && submit({
              intent: "move-file", documentId: documentId.trim(),
              workgroupId: moveGroup.firebaseKey, destinationFolderId: destination.id,
            })}
            className="w-full rounded-lg bg-teal-600 px-4 py-3 text-white hover:bg-teal-700 disabled:opacity-40">
            {busy ? "Movendo…" : destination ? `3. Mover para “${destination.name}”` : "3. Mover arquivo"}
          </button>
        </section>
      )}
    </main>
  );
}
