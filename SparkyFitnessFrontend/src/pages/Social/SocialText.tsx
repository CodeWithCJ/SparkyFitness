import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const ALLOWED = ['p', 'br', 'strong', 'em', 'del', 'ul', 'ol', 'li', 'a'];

/**
 * A post's or comment's text: bold, italic, strikethrough, lists and links.
 * No headings, pictures or HTML; anything else shows as its text.
 */
export const SocialText = ({ children }: { children: string }) => (
  <div className="break-words text-[15px] leading-relaxed [&_a]:font-medium [&_a]:text-primary [&_a:hover]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_p]:whitespace-pre-wrap [&_ul]:list-disc [&_ul]:pl-5">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      allowedElements={ALLOWED}
      unwrapDisallowed
      skipHtml
      components={{
        a: ({ href, children: label }) => (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow">
            {label}
          </a>
        ),
      }}
    >
      {children}
    </ReactMarkdown>
  </div>
);
