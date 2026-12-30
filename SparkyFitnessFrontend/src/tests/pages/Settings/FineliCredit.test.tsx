import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../../../../public/locales/en/translation.json';
import { FineliCredit } from '@/pages/Settings/FineliCredit';

// The real library: the mock does not parse the tags that make the links.
jest.unmock('react-i18next');

describe('FineliCredit', () => {
  beforeAll(async () => {
    await i18n.use(initReactI18next).init({
      lng: 'en',
      resources: { en: { translation: en } },
      interpolation: { escapeValue: false },
    });
  });

  it('puts the source and licence names inside their links', () => {
    render(<FineliCredit />);

    expect(screen.getByRole('link', { name: 'Fineli' })).toHaveAttribute(
      'href',
      'https://fineli.fi'
    );
    expect(screen.getByRole('link', { name: /CC BY 4\.0/ })).toHaveAttribute(
      'href',
      'https://creativecommons.org/licenses/by/4.0/'
    );
  });
});
