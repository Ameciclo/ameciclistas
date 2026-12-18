import type { FirebaseWorkgroup } from "./types";

type GroupName = Pick<FirebaseWorkgroup, "name" | "title">;

/** Suggestions are display defaults only; existing records are not rewritten. */
export function suggestWorkgroupEmoji(group: GroupName): string {
  const name = `${group.name} ${group.title || ""}`.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const suggestions: [RegExp, string][] = [
    [/devtest|\bdev\b/, "🧪"],
    [/tecnologia/, "💻"],
    [/conselho/, "🏛️"],
    [/coordenacao/, "🧭"],
    [/captacao/, "🧲"],
    [/comunicacao/, "📣"],
    [/financeiro/, "💰"],
    [/secretaria/, "📝"],
    [/escola|cicloativismo/, "🚲"],
    [/formacao/, "🎓"],
    [/cultura/, "🎭"],
    [/pesquisa/, "🔬"],
    [/incidencia/, "📢"],
    [/interpautas/, "🗂️"],
  ];
  return suggestions.find(([pattern]) => pattern.test(name))?.[1] || "👥";
}

export function getWorkgroupEmoji(group: GroupName & { emoji?: string }): string {
  return group.emoji?.trim() || suggestWorkgroupEmoji(group);
}

export function isWorkgroupEmoji(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 32) return false;
  const segments = [...new Intl.Segmenter("pt-BR", { granularity: "grapheme" }).segment(trimmed)];
  return segments.length === 1 && /[\p{Extended_Pictographic}\p{Regional_Indicator}]|[0-9#*]\uFE0F?\u20E3/u.test(trimmed);
}

/** Never serialize the Telegram file URL: it may contain the bot token. */
export function getWorkgroupIconPath(group: Pick<FirebaseWorkgroup, "iconUrl" | "firebaseKey">) {
  return group.iconUrl ? `/api/tg-icon?group=${encodeURIComponent(group.firebaseKey)}` : undefined;
}
