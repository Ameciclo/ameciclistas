import { json } from "@remix-run/node";
import { loadOrganizationData } from "~/api/organization.server";

export async function loader() {
  const data = await loadOrganizationData();
  return json({
    ...data,
    workgroups: data.workgroups.filter((group) => !group.labels?.oculto),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
