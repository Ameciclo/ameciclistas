import db from "./firebaseAdmin.server";
import { listFolders } from "./googleDrive.server";
import { searchCachedFolders, type CachedFolderLevel } from "~/utils/driveFolders";
import { getWorkgroups } from "./firebaseConnection.server";
import { resolveDriveGroup } from "~/utils/driveFolders";
import type { FirebaseWorkgroup } from "~/utils/types";

export async function getDriveWorkgroup(requested: string): Promise<FirebaseWorkgroup> {
  const groups: FirebaseWorkgroup[] = await getWorkgroups();
  const group = resolveDriveGroup(groups.filter((g) => g.folderId && !g.labels?.oculto), requested);
  if (!group?.folderId || !/^[\w-]+$/.test(group.folderId)) {
    throw new Response("Grupo de trabalho inválido", { status: 400 });
  }
  return group;
}

export async function isWorkgroupRoot(folderId: string) {
  const groups: FirebaseWorkgroup[] = await getWorkgroups();
  return groups.some((group) => group.folderId === folderId);
}

// The bot namespaces the cache with the Telegram chat ID, not the Firebase workgroup key.
export function getDriveCacheId(group: FirebaseWorkgroup) {
  const id = String(group.chatId || group.firebaseKey);
  if (/[.#$/[\]]/.test(id)) throw new Response("ID de grupo inválido", { status: 400 });
  return id;
}

export async function searchFolderCache(workgroupId: string, rootId: string, rootName: string, query: string) {
  const snapshot = await db.ref(`folders/workgroup_${workgroupId}/levels`).once("value");
  return searchCachedFolders(
    (snapshot.val() || {}) as Record<string, CachedFolderLevel>,
    { id: rootId, name: rootName },
    query,
  );
}

export async function requireFolderInWorkgroup(group: FirebaseWorkgroup, folderId: string) {
  if (!/^[\w-]+$/.test(folderId)) throw new Response("ID de pasta inválido", { status: 400 });
  if (folderId === group.folderId) return;
  const snapshot = await db.ref(`folders/workgroup_${getDriveCacheId(group)}/levels`).once("value");
  const levels = (snapshot.val() || {}) as Record<string, CachedFolderLevel>;
  const queue = [group.folderId!];
  const visited = new Set<string>();
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    if (id === folderId) return;
    if (visited.has(id)) continue;
    visited.add(id);
    queue.push(...Object.values(levels[id]?.children || {}).map((child) => child.id));
  }
  throw new Response("Pasta não encontrada na árvore deste grupo. Navegue novamente pela raiz.", { status: 403 });
}

export interface FolderNode {
  id: string;
  name: string;
  children: { [key: string]: { id: string; name: string } };
  lastUpdate?: string;
}

interface FolderLevelCache {
  name: string;
  children: { [id: string]: { id: string; name: string } };
  lastUpdate: string;
}

const CACHE_TTL_MS = 60 * 60 * 1000; // 1h, same as bot

function folderCacheRef(workgroupId: string, folderId: string) {
  // Mirrors bot: folders/workgroup_${workgroupId}/levels/${folderId}
  return db.ref(`folders/workgroup_${workgroupId}/levels/${folderId}`);
}

function workgroupCacheRef(workgroupId: string) {
  return db.ref(`folders/workgroup_${workgroupId}`);
}

export async function getOrCacheFolderLevel(
  workgroupId: string,
  folderId: string,
  folderName: string,
  forceRefresh = false
): Promise<FolderNode> {
  const ref = folderCacheRef(workgroupId, folderId);

  if (!forceRefresh) {
    const snapshot = await ref.once("value");
    const cached = snapshot.val() as FolderLevelCache | null;
    if (cached?.lastUpdate) {
      const age = Date.now() - new Date(cached.lastUpdate).getTime();
      if (age < CACHE_TTL_MS) {
        return { id: folderId, name: cached.name || folderName, children: cached.children || {}, lastUpdate: cached.lastUpdate };
      }
    }
  }

  const subfolders = await listFolders(folderId);
  const children: { [id: string]: { id: string; name: string } } = {};
  for (const sf of subfolders) {
    children[sf.id] = { id: sf.id, name: sf.name };
  }
  const cacheData: FolderLevelCache = { name: folderName, children, lastUpdate: new Date().toISOString() };
  await ref.set(cacheData);
  return { id: folderId, name: folderName, children, lastUpdate: cacheData.lastUpdate };
}

export async function clearFolderCache(workgroupId: string): Promise<void> {
  await workgroupCacheRef(workgroupId).remove();
}

export async function forceRefreshFolderLevel(workgroupId: string, folderId: string, folderName: string) {
  return getOrCacheFolderLevel(workgroupId, folderId, folderName, true);
}
