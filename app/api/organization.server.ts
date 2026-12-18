import { getWorkgroups } from "./firebaseConnection.server";
import { loadStrapiCatalog } from "./cms.server";
import { getWorkgroupIconPath } from "~/utils/workgroupPresentation";
import type { FirebaseWorkgroup } from "~/utils/types";

export async function loadOrganizationData() {
  const [groups, cms] = await Promise.all([getWorkgroups(), loadStrapiCatalog()]);
  return {
    workgroups: (groups as FirebaseWorkgroup[])
      .map((group) => ({ ...group, iconUrl: getWorkgroupIconPath(group) }))
      .sort((a, b) => (a.title || a.name).localeCompare(b.title || b.name, "pt-BR")),
    ...cms,
  };
}
