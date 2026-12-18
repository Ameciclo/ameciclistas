import { ORGANIZATION_SECTIONS, matchesOrganization, type OrganizationFilter as Filter, type OrganizationSectionId } from "~/utils/organization";

export function OrganizationBadge({ sectionId }: { sectionId: OrganizationSectionId }) {
  const section = ORGANIZATION_SECTIONS.find((item) => item.id === sectionId)!;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium"
      style={{ color: section.color, borderColor: section.color, background: section.background }}>
      {section.label}{["funcionamento", "ampliacao", "participacao"].includes(sectionId) && ` · ${section.kind}`}
    </span>
  );
}

export function OrganizationFilter({
  value, onChange, sections, disabled = false, noun = "grupos",
}: {
  value: Filter; onChange: (filter: Filter) => void;
  sections: OrganizationSectionId[]; disabled?: boolean; noun?: string;
}) {
  function option(id: OrganizationSectionId) {
    const section = ORGANIZATION_SECTIONS.find((item) => item.id === id)!;
    const selected = value === id;
    const count = sections.filter((item) => matchesOrganization(item, id)).length;
    const countLabel = count === 1 ? noun.replace(/s$/, "") : noun;
    return (
      <button key={id} type="button" disabled={disabled} aria-pressed={selected} onClick={() => onChange(id)}
        title={`${section.kind}: ${section.examples}`}
        className={`min-w-0 rounded-lg border-2 px-2.5 py-2 text-left transition disabled:opacity-50 ${selected ? "shadow-sm ring-2 ring-teal-700 ring-offset-2" : "hover:brightness-95"}`}
        style={{ borderColor: section.color, background: section.background, color: section.color }}>
        <span className="block break-words text-xs font-semibold leading-tight sm:text-sm">{selected ? "✓ " : ""}{section.label}</span>
        <span className="mt-1 block text-xs opacity-90">{count} {countLabel}</span>
      </button>
    );
  }
  return (
    <section aria-label="Filtrar pela estrutura da Ameciclo" className="mb-6 space-y-3 rounded-xl border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">Estrutura da Ameciclo</h2>
        <button type="button" disabled={disabled} aria-pressed={value === "all"} onClick={() => onChange("all")}
          className="rounded-full border px-3 py-1.5 text-xs text-teal-800">{value === "all" ? "✓ " : ""}Todos ({sections.length})</button>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">Diretrizes programáticas</p>
        <div className="grid grid-cols-3 gap-2">{(["incidir", "articular", "cultuar"] as const).map(option)}</div>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">Fortalecimento Institucional · diretriz transversal</p>
        <div className="space-y-2">
          <div className="grid grid-cols-1">{option("fortalecer")}</div>
          <div className="grid grid-cols-3 gap-2">{(["funcionamento", "ampliacao", "participacao"] as const).map(option)}</div>
        </div>
      </div>
      {sections.includes("unclassified") && (
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-500">Fora do organograma</p>
          <div className="grid grid-cols-1">{option("unclassified")}</div>
        </div>
      )}
    </section>
  );
}
