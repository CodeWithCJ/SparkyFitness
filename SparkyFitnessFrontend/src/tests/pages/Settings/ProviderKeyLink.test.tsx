import { render, screen } from '@testing-library/react';
import { ProviderKeyLink } from '@/pages/Settings/ProviderKeyLink';

it.each(['hevy', 'liftosaur', 'intervals'] as const)(
  'links to the %s key page',
  (providerType) => {
    render(<ProviderKeyLink providerType={providerType} />);
    expect(screen.getByRole('link').getAttribute('href')).toMatch(/^https:/);
  }
);
