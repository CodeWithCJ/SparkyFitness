import type { PostProcessorModule } from 'i18next';

/**
 * Strings mark a hyperlink with `<link>…</link>`, but `link` is a void HTML
 * element to the parser behind `<Trans>`: it closes the tag at once, so the
 * anchor renders empty and nothing is clickable. Renaming the tag as each
 * string is read fixes every language without editing translations. `<Trans>`
 * therefore takes the anchor as `components={{ docLink: <a … /> }}`.
 */
export const linkTagProcessor: PostProcessorModule = {
  type: 'postProcessor',
  name: 'linkTag',
  process: (value) =>
    typeof value === 'string'
      ? value.replace(/<(\/?)link>/g, '<$1docLink>')
      : value,
};
