import { render } from '@testing-library/react';
import { Trans, initReactI18next } from 'react-i18next';
import i18next from 'i18next';
import { linkTagProcessor } from '@/utils/i18nLinkTag';
import en from '../../../public/locales/en/translation.json';
import de from '../../../public/locales/de/translation.json';

jest.unmock('react-i18next');

/** Every string of a locale that marks a link. */
function linkStrings(node: unknown): string[] {
  if (typeof node === 'string') return node.includes('<link>') ? [node] : [];
  return Object.values(node as Record<string, unknown>).flatMap(linkStrings);
}

const i18n = i18next.createInstance();
beforeAll(() =>
  i18n
    .use(initReactI18next)
    .use(linkTagProcessor)
    .init({ lng: 'en', resources: {}, postProcess: [linkTagProcessor.name] })
);

it.each([
  ['English', en],
  ['German', de],
])('puts the text of every %s link inside its anchor', (_name, locale) => {
  const strings = linkStrings(locale);
  expect(strings.length).toBeGreaterThan(0);
  for (const text of strings) {
    const { container, unmount } = render(
      <Trans
        i18n={i18n}
        i18nKey="missing"
        defaults={text}
        components={{ docLink: <a href="https://example.test" /> }}
      />
    );
    expect(container.querySelector('a')?.textContent).not.toBe('');
    unmount();
  }
});
