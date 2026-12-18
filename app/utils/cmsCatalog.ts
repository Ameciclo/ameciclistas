import { normalizeGroupName } from "./organization";
import { getWorkgroupEmoji } from "./workgroupPresentation";

export interface CmsWorkgroup {
  documentId: string;
  name: string;
  directive: string | null;
}
export interface CmsProject {
  documentId: string;
  name: string;
  slug: string;
  description: string;
  goal: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  imageUrl: string | null;
  imageAlt: string;
  workgroupId: string | null;
}
export interface CmsCatalog {
  projects: CmsProject[];
  workgroups: CmsWorkgroup[];
}

/** Display only: explicit CMS links take priority, ambiguous matches never inherit an emoji. */
export function presentCmsWorkgroups(
  workgroups: CmsWorkgroup[],
  localGroups: { name: string; title?: string; emoji?: string; strapiWorkgroupId?: string | null }[],
) {
  return [...workgroups].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((group) => {
    const matches = localGroups.filter((local) => matchCmsWorkgroup(local, workgroups)?.documentId === group.documentId);
    return { ...group, emoji: getWorkgroupEmoji(matches.length === 1 ? matches[0] : { name: group.name }) };
  });
}

/** Current organizational groups come from Firebase, plus movements not yet registered there. */
export function currentCmsWorkgroups(
  workgroups: CmsWorkgroup[],
  localGroups: { name: string; strapiWorkgroupId?: string | null; labels?: Record<string, boolean> }[],
) {
  const active = localGroups.filter((group) => !group.labels?.oculto && normalizeGroupName(group.name) !== "devtest");
  const linkedIds = active.map((group) => matchCmsWorkgroup(group, workgroups)?.documentId).filter(Boolean);
  const movementNames = new Set(["mulheres", "ciclopreto"]);
  return workgroups.filter((group) =>
    linkedIds.filter((id) => id === group.documentId).length === 1 ||
    (movementNames.has(normalizeGroupName(group.name)) &&
      workgroups.filter((item) => normalizeGroupName(item.name) === normalizeGroupName(group.name)).length === 1),
  );
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  if (raw.data !== undefined) return record(raw.data);
  return raw.attributes && typeof raw.attributes === "object"
    ? { ...raw, ...raw.attributes as Record<string, unknown> } : raw;
}
function text(value: unknown) { return typeof value === "string" ? value : ""; }
function documentId(value: Record<string, unknown>) {
  return text(value.documentId) || (typeof value.id === "number" ? String(value.id) : "");
}
function safeImage(value: unknown, baseUrl: string) {
  if (typeof value !== "string" || !value) return null;
  try {
    const url = new URL(value, baseUrl);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function normalizeCmsWorkgroup(value: unknown): CmsWorkgroup {
  const data = record(value);
  return { documentId: documentId(data), name: text(data.name), directive: text(data.directive) || null };
}
export function normalizeCmsProject(value: unknown, baseUrl: string): CmsProject {
  const data = record(value);
  const image = record(data.media);
  const workgroup = record(data.workgroup);
  return {
    documentId: documentId(data), name: text(data.name), slug: text(data.slug),
    description: text(data.description), goal: text(data.goal), status: text(data.project_status),
    startDate: text(data.startDate) || null, endDate: text(data.endDate) || null,
    imageUrl: safeImage(image.url, baseUrl), imageAlt: text(image.alternativeText) || text(data.name),
    workgroupId: documentId(workgroup) || null,
  };
}

/** Explicit mapping wins. Name matching is exact/aliased and unambiguous, never inferred from project prose. */
export function matchCmsWorkgroup(
  group: { name: string; strapiWorkgroupId?: string | null },
  workgroups: CmsWorkgroup[],
) {
  if (group.strapiWorkgroupId !== undefined) {
    return workgroups.find((item) => item.documentId === group.strapiWorkgroupId);
  }
  const matches = workgroups.filter((item) => normalizeGroupName(item.name) === normalizeGroupName(group.name));
  return matches.length === 1 ? matches[0] : undefined;
}

export const PROJECT_STATUS_LABELS: Record<string, string> = {
  ongoing: "Em andamento", paused: "Pausado", finished: "Realizado",
};
