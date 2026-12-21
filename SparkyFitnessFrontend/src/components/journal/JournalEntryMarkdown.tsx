import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  journalPhotoIdFromSrc,
  journalPhotoPath,
  type JournalPhotoResponse,
} from '@workspace/shared';
import { cn } from '@/lib/utils';

interface JournalEntryMarkdownProps {
  entryText: string;
  photos?: JournalPhotoResponse[];
  className?: string;
}

/**
 * Shows a journal entry with its Markdown formatting. Only stored journal
 * pictures are drawn; any other image link in the text stays hidden.
 */
export function JournalEntryMarkdown({
  entryText,
  photos = [],
  className,
}: JournalEntryMarkdownProps) {
  const byId = new Map(photos.map((photo) => [photo.id, photo]));
  const components: Components = {
    h1: ({ ...props }) => (
      <h1 className="mt-4 mb-2 text-2xl font-bold first:mt-0" {...props} />
    ),
    h2: ({ ...props }) => (
      <h2 className="mt-4 mb-2 text-xl font-semibold first:mt-0" {...props} />
    ),
    h3: ({ ...props }) => (
      <h3 className="mt-3 mb-1.5 text-lg font-semibold first:mt-0" {...props} />
    ),
    p: ({ ...props }) => (
      <p className="my-2 leading-7 first:mt-0 last:mb-0" {...props} />
    ),
    ul: ({ ...props }) => (
      <ul
        className="my-2 list-disc space-y-1 pl-6 first:mt-0 last:mb-0"
        {...props}
      />
    ),
    ol: ({ ...props }) => (
      <ol
        className="my-2 list-decimal space-y-1 pl-6 first:mt-0 last:mb-0"
        {...props}
      />
    ),
    li: ({ ...props }) => <li className="leading-7" {...props} />,
    blockquote: ({ ...props }) => (
      <blockquote
        className="my-3 border-l-4 border-primary/40 bg-muted/40 py-1 pl-4 italic text-muted-foreground"
        {...props}
      />
    ),
    code: ({ ...props }) => (
      <code className="rounded bg-muted px-1.5 py-0.5 text-sm" {...props} />
    ),
    pre: ({ ...props }) => (
      <pre
        className="my-3 overflow-x-auto rounded-md bg-muted p-3 text-sm"
        {...props}
      />
    ),
    hr: () => <hr className="my-4 border-border" />,
    a: ({ href, children, ...props }) => {
      const safe = href && /^https?:\/\//i.test(href) ? href : undefined;
      return (
        <a
          {...props}
          href={safe}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary underline underline-offset-2"
        >
          {children}
        </a>
      );
    },
    table: ({ ...props }) => (
      <div className="my-3 overflow-x-auto">
        <table className="w-full border-collapse text-sm" {...props} />
      </div>
    ),
    th: ({ ...props }) => (
      <th
        className="border border-border bg-muted px-2 py-1 text-left font-semibold"
        {...props}
      />
    ),
    td: ({ ...props }) => (
      <td className="border border-border px-2 py-1" {...props} />
    ),
    input: (props) => (
      <input
        {...props}
        disabled
        className="mr-1.5 inline-block align-middle accent-primary"
      />
    ),
    img: ({ src, alt }) => {
      const id = journalPhotoIdFromSrc(typeof src === 'string' ? src : null);
      if (!id) return null;
      const photo = byId.get(id);
      if (!photo) return null;
      return (
        <img
          src={journalPhotoPath(id)}
          alt={alt || 'Journal picture'}
          loading="lazy"
          className="my-2 max-h-[480px] w-auto max-w-full rounded-lg border border-border object-contain"
        />
      );
    },
  };

  return (
    <div className={cn('text-foreground', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {entryText}
      </ReactMarkdown>
    </div>
  );
}
