export const ORGANIZATION_SECTIONS = [
  { id: "incidir", label: "Incidência Política", kind: "Diretriz programática", color: "#00875a", background: "#e8faf1", examples: "Incidência · Pesquisa" },
  { id: "articular", label: "Articulação Institucional", kind: "Diretriz programática", color: "#007d89", background: "#e5f8fb", examples: "Formação Externa · Interpautas" },
  { id: "cultuar", label: "Cultura da Bicicleta", kind: "Diretriz programática", color: "#be3042", background: "#fff0f1", examples: "Cultura · Escola de Cicloativismo" },
  { id: "fortalecer", label: "Fortalecimento Institucional", kind: "Diretriz transversal", color: "#766100", background: "#fffbd6", examples: "Funcionamento · Ampliação · Participação" },
  { id: "funcionamento", label: "Funcionamento", kind: "Direções", color: "#4b5563", background: "#f1f3f5", examples: "Coordenação · Secretaria · Financeiro" },
  { id: "ampliacao", label: "Ampliação", kind: "Propulsores", color: "#7844a6", background: "#f5ebff", examples: "Captação · Comunicação · Tecnologia" },
  { id: "participacao", label: "Participação", kind: "Movimentos", color: "#936000", background: "#fff3df", examples: "Conselho Político · Mulheres · Ciclopreta" },
  { id: "unclassified", label: "Sem classificação", kind: "A confirmar", color: "#64748b", background: "#f8fafc", examples: "Grupos ainda não posicionados na estrutura" },
] as const;

export type OrganizationSectionId = typeof ORGANIZATION_SECTIONS[number]["id"];
export type OrganizationFilter = OrganizationSectionId | "all";
type Group = { name: string; title?: string; organizationSection?: string | null };

export function normalizeGroupName(value: string) {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/^gt\s+/, "").replace(/\s*-\s*(?:ameciclo|propulsao.*|direcao.*|movimento.*)$/, "")
    .replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string> = {
    tecnologiadainformacao: "tecnologia", captacaoderecursos: "captacao", ciclopreta: "ciclopreto",
  };
  return Object.hasOwn(aliases, normalized) ? aliases[normalized] : normalized;
}

export function isOrganizationSection(value: string): value is OrganizationSectionId {
  return ORGANIZATION_SECTIONS.some((section) => section.id === value);
}

export function getOrganizationSection(group: Group, strapiDirective?: string | null) {
  if (group.organizationSection && isOrganizationSection(group.organizationSection)) {
    return ORGANIZATION_SECTIONS.find((section) => section.id === group.organizationSection)!;
  }
  const defaults: Record<string, OrganizationSectionId> = {
    incidencia: "incidir", pesquisa: "incidir",
    formacaoexterna: "articular", interpautas: "articular",
    cultura: "cultuar", escoladecicloativismo: "cultuar",
    coordenacao: "funcionamento", secretaria: "funcionamento", financeiro: "funcionamento",
    captacao: "ampliacao", comunicacao: "ampliacao", tecnologia: "ampliacao",
    conselhopolitico: "participacao", mulheres: "participacao", ciclopreto: "participacao",
  };
  const name = normalizeGroupName(group.name);
  const suggested = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
  // The supplied organogram takes precedence over older CMS directives. No inferred value is persisted.
  const id = suggested || (strapiDirective && isOrganizationSection(strapiDirective) ? strapiDirective : "unclassified");
  return ORGANIZATION_SECTIONS.find((section) => section.id === id)!;
}

export function matchesOrganization(section: OrganizationSectionId, filter: OrganizationFilter) {
  return filter === "all" || section === filter ||
    (filter === "fortalecer" && ["funcionamento", "ampliacao", "participacao"].includes(section));
}

export function organizationFilter(value: string | null): OrganizationFilter {
  return value && isOrganizationSection(value) ? value : "all";
}

/** These filters operate on already-loaded data; auth/context changes must still revalidate. */
export function isOrganizationFilterNavigation(current: URL, next: URL) {
  if (current.pathname !== next.pathname) return false;
  const allowed = new Set(["estrutura", "grupo", "projeto", "situacao", "busca"]);
  const changed = [...new Set([...current.searchParams.keys(), ...next.searchParams.keys()])]
    .filter((key) => JSON.stringify(current.searchParams.getAll(key)) !== JSON.stringify(next.searchParams.getAll(key)));
  return changed.length > 0 && changed.every((key) => allowed.has(key));
}
