import { fireEvent, render, screen } from '@testing-library/react';
import { splitTextLinks } from '@workspace/shared';
import '@testing-library/jest-dom';
import { LinkifiedText } from '@/components/LinkifiedText';

describe('splitTextLinks (#3511)', () => {
  it('keeps text without links as one part', () => {
    expect(splitTextLinks('Keep your back straight.')).toEqual([
      { text: 'Keep your back straight.' },
    ]);
  });

  it('finds http and https links and leaves sentence punctuation out', () => {
    expect(
      splitTextLinks(
        'Form: https://musclewiki.com/squat. Also (see http://example.com/a_(b)).'
      )
    ).toEqual([
      { text: 'Form: ' },
      {
        text: 'https://musclewiki.com/squat',
        href: 'https://musclewiki.com/squat',
      },
      { text: '. Also (see ' },
      { text: 'http://example.com/a_(b)', href: 'http://example.com/a_(b)' },
      { text: ').' },
    ]);
  });

  it('never links other schemes', () => {
    expect(splitTextLinks('javascript:alert(1) ftp://x.org')).toEqual([
      { text: 'javascript:alert(1) ftp://x.org' },
    ]);
  });
});

describe('LinkifiedText', () => {
  it('opens links in a new tab without triggering the parent click', () => {
    const onRowClick = jest.fn();
    render(
      <div onClick={onRowClick}>
        <LinkifiedText text="Video: https://youtu.be/abc" />
      </div>
    );
    const link = screen.getByRole('link', { name: 'https://youtu.be/abc' });
    expect(link).toHaveAttribute('href', 'https://youtu.be/abc');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    fireEvent.click(link);
    expect(onRowClick).not.toHaveBeenCalled();
    expect(screen.getByText('Video:', { exact: false })).toBeInTheDocument();
  });
});
