export interface FolderEntry {
  id: string;
  name: string;
}

export interface CachedFolderLevel {
  name: string;
  children?: Record<string, FolderEntry>;
  lastUpdate?: string;
}

export interface FolderSearchResult extends FolderEntry {
  breadcrumb: FolderEntry[];
}

const normalize = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

/** Search reachable cached descendants, without querying Drive or creating a second index. */
export function searchCachedFolders(
  levels: Record<string, CachedFolderLevel>,
  root: FolderEntry,
  query: string,
): { results: FolderSearchResult[]; incomplete: boolean } {
  const results: FolderSearchResult[] = [];
  const visited = new Set<string>();
  const queue: FolderEntry[][] = [[root]];
  const term = normalize(query.trim());
  let incomplete = false;
  for (let index = 0; index < queue.length; index++) {
    const breadcrumb = queue[index];
    const folder = breadcrumb[breadcrumb.length - 1];
    if (visited.has(folder.id)) continue;
    visited.add(folder.id);
    if (breadcrumb.length > 1 && term && normalize(folder.name).includes(term)) {
      results.push({ ...folder, breadcrumb });
    }
    const level = levels[folder.id];
    if (!level) {
      incomplete = true;
      continue;
    }
    for (const child of Object.values(level.children || {})) {
      queue.push([...breadcrumb, child]);
    }
  }
  return {
    results: results.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    incomplete,
  };
}

export function resolveDriveGroup<T extends { firebaseKey: string; chatId?: string; folderId?: string }>(
  groups: T[],
  requested: string,
): T | undefined {
  if (!requested) return undefined;
  return groups.find((group) =>
    group.firebaseKey === requested || String(group.chatId) === requested || group.folderId === requested,
  );
}
