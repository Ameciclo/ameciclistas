import { json, type LoaderFunctionArgs } from "@remix-run/node";
import { requireDriveUser } from "~/api/driveAuth.server";
import { getOrCacheFolderLevel, forceRefreshFolderLevel, getDriveWorkgroup,
  getDriveCacheId, requireFolderInWorkgroup, searchFolderCache } from "~/api/googleDriveFolderCache.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireDriveUser(request);

  const url = new URL(request.url);
  const workgroupIdRaw = url.searchParams.get("workgroupId") || "";
  const folderId = url.searchParams.get("folderId") || "";
  const folderName = url.searchParams.get("folderName") || "Pasta";
  const query = (url.searchParams.get("q") || "").trim().slice(0, 120);
  const refresh = url.searchParams.get("refresh") === "1";

  if (!workgroupIdRaw || !folderId) {
    return json({ error: "Parâmetros obrigatórios: workgroupId, folderId" }, { status: 400 });
  }

  try {
    const group = await getDriveWorkgroup(workgroupIdRaw);
    const workgroupId = getDriveCacheId(group);
    await requireFolderInWorkgroup(group, folderId);
    if (query) {
      const search = await searchFolderCache(workgroupId, folderId, folderName, query);
      return json({ search, folderId, query }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const level = refresh
      ? await forceRefreshFolderLevel(workgroupId, folderId, folderName)
      : await getOrCacheFolderLevel(workgroupId, folderId, folderName);

    const children = Object.values(level.children || {}).sort((a: any, b: any) =>
      (a.name || "").localeCompare(b.name || "", "pt-BR")
    );

    return json({ level: { id: level.id, name: level.name, children, lastUpdate: level.lastUpdate } },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error: any) {
    if (error instanceof Response) return json({ error: await error.text() }, { status: error.status });
    console.error("Erro ao listar nível de pastas:", error);
    return json({ error: error?.message || "Erro ao carregar pastas" }, { status: 500 });
  }
};
