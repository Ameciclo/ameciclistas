import { useEffect, useState } from "react";
import { useFetcher } from "@remix-run/react";
import type { FolderEntry, FolderSearchResult } from "~/utils/driveFolders";

export type FolderSelection = FolderEntry & { breadcrumb: FolderEntry[] };
type FolderResponse = {
  level?: FolderEntry & { children: FolderEntry[] };
  search?: { results: FolderSearchResult[]; incomplete: boolean };
  query?: string;
  folderId?: string;
  error?: string;
};

interface FolderNavigatorProps {
  workgroupId: string;
  rootFolderId: string;
  rootLabel: string;
  onSelectFolder?: (folder: FolderSelection | null) => void;
  refreshKey?: string;
}

export function FolderNavigator({
  workgroupId, rootFolderId, rootLabel, onSelectFolder, refreshKey,
}: FolderNavigatorProps) {
  const fetcher = useFetcher<FolderResponse>();
  const [breadcrumb, setBreadcrumb] = useState<FolderEntry[]>([{ id: rootFolderId, name: rootLabel }]);
  const [query, setQuery] = useState("");
  const current = breadcrumb[breadcrumb.length - 1];
  const term = query.trim();

  function load(force = false) {
    const params = new URLSearchParams({
      workgroupId, folderId: current.id, folderName: current.name,
    });
    if (term) params.set("q", term);
    if (force) params.set("refresh", "1");
    fetcher.load(`/api/google-drive/folder-level?${params}`);
  }

  useEffect(() => {
    onSelectFolder?.(null);
    const timer = window.setTimeout(() => load(), term ? 250 : 0);
    return () => window.clearTimeout(timer);
    // Fetcher and callback objects are not navigation dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workgroupId, current.id, term, refreshKey]);

  const level = fetcher.data?.level?.id === current.id ? fetcher.data.level : undefined;
  const search = fetcher.data?.folderId === current.id && fetcher.data.query === term
    ? fetcher.data.search : undefined;
  const loading = fetcher.state !== "idle" || (!fetcher.data?.error && !(term ? search : level));

  useEffect(() => {
    // Never enable a mutation using a previous folder's stale result or an error response.
    if (!term && level && fetcher.state === "idle") {
      onSelectFolder?.({ id: current.id, name: current.name, breadcrumb });
    } else {
      onSelectFolder?.(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.id, term, level, fetcher.state]);

  function navigate(path: FolderEntry[]) {
    onSelectFolder?.(null);
    setQuery("");
    setBreadcrumb(path);
  }

  function back() {
    if (breadcrumb.length > 1) navigate(breadcrumb.slice(0, -1));
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
      <div className="flex items-start justify-between gap-3 border-b bg-gray-50 p-3">
        <nav aria-label="Caminho da pasta" className="flex flex-wrap items-center gap-1 text-sm min-w-0">
          {breadcrumb.map((folder, index) => (
            <span key={folder.id} className="flex items-center gap-1">
              {index > 0 && <span className="text-gray-400">/</span>}
              <button type="button"
                onClick={() => index === breadcrumb.length - 1 ? back() : navigate(breadcrumb.slice(0, index + 1))}
                title={index === breadcrumb.length - 1 && index > 0 ? "Voltar à pasta anterior" : folder.name}
                className="text-teal-700 hover:underline break-words">
                {folder.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="flex shrink-0 gap-1">
          <button type="button" disabled={loading || !!term} onClick={() => load(true)}
            title="Atualizar pastas" aria-label="Atualizar pastas"
            className="rounded-lg border bg-white p-2 disabled:opacity-40">🔄</button>
          <a href={`https://drive.google.com/drive/folders/${current.id}`} target="_blank" rel="noreferrer"
            title="Abrir no Google Drive" aria-label="Abrir no Google Drive"
            className="rounded-lg border bg-white p-2">↗</a>
        </div>
      </div>
      <div className="p-3">
        <label className="sr-only" htmlFor={`folder-search-${workgroupId}`}>Buscar nas pastas e subpastas</label>
        <input id={`folder-search-${workgroupId}`} type="search" value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar nesta pasta e nas subpastas…"
          className="w-full rounded-lg border p-2 text-sm" />
        {term && <p className="mt-2 text-xs text-gray-500">
          Busca nas subpastas disponíveis no Firebase. Pastas ainda não carregadas não entram na busca.
        </p>}
      </div>
      {fetcher.data?.error ? (
        <p role="alert" className="px-3 pb-3 text-sm text-red-700">{fetcher.data.error}</p>
      ) : loading ? (
        <p role="status" className="p-4 text-sm text-gray-500">Carregando pastas…</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto divide-y border-t text-sm">
          {!term && breadcrumb.length > 1 && (
            <li><button type="button" onClick={back} className="w-full text-left p-3 text-teal-700 hover:bg-teal-50">← Pasta anterior</button></li>
          )}
          {term ? search?.results.map((folder) => (
            <li key={folder.id}>
              <button type="button" onClick={() => navigate([...breadcrumb.slice(0, -1), ...folder.breadcrumb])}
                className="w-full text-left p-3 hover:bg-teal-50">
                📂 {folder.name}
                <span className="block mt-1 text-xs text-gray-500">{folder.breadcrumb.map((item) => item.name).join(" / ")}</span>
              </button>
            </li>
          )) : level?.children.map((folder) => (
            <li key={folder.id}>
              <button type="button" onClick={() => navigate([...breadcrumb, folder])}
                className="flex w-full items-center gap-2 p-3 text-left hover:bg-teal-50">
                <span>📂</span><span className="break-words">{folder.name}</span><span className="ml-auto text-gray-400">›</span>
              </button>
            </li>
          ))}
          {(term ? !search?.results.length : !level?.children.length) && (
            <li className="p-4 text-gray-500">
              {term ? "Nenhuma pasta encontrada no cache disponível." : "Nenhuma subpasta retornada. Isso não confirma permissão de escrita."}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
