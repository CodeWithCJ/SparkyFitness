import type { ShareCardModel } from './types.ts';

/** The card as plain text, showing exactly what the picture shows. */
export function shareCardToText(model: ShareCardModel): string {
  const lines = [
    [model.title, model.subtitle].filter(Boolean).join(' · '),
    model.hero
      ? [model.hero.value, model.hero.label].filter(Boolean).join(' ')
      : '',
    model.ring?.today
      ? `${model.ring.today.label}: ${model.ring.today.text}`
      : '',
    ...(model.stats ?? []).map((s) => `${s.label}: ${s.value}`),
    ...(model.rows ?? []).map((r) => `${r.label}: ${r.value}`),
    ...(model.images ?? []).map((i) => i.caption ?? ''),
    model.note ?? '',
  ];
  return lines.filter(Boolean).join('\n');
}
