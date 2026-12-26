import ReactMarkdown from 'react-markdown';
import { Link } from 'react-router-dom';
import remarkGfm from 'remark-gfm';
import { linkMentions, mentionedHandle } from '@workspace/shared';

const ALLOWED = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'ul',
  'ol',
  'li',
  'a',
  'h1',
  'h2',
  'h3',
  'blockquote',
  'code',
  'pre',
  'hr',
  'input',
];

/** How post text looks, both while it is written and once it is posted. */
export const SOCIAL_TEXT_CLASS =
  'break-words text-[15px] leading-relaxed ' +
  '[&_a]:font-medium [&_a]:text-primary [&_a:hover]:underline ' +
  '[&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold ' +
  '[&>*+*]:mt-2 ' +
  '[&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 ' +
  '[&_ul:is([data-type=taskList],.contains-task-list)]:list-none [&_ul:is([data-type=taskList],.contains-task-list)]:pl-0 ' +
  '[&_li[data-checked]]:flex [&_li[data-checked]]:gap-2 [&_input]:mr-1.5 [&_input]:accent-primary ' +
  '[&_blockquote]:border-l-4 [&_blockquote]:border-primary/40 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground ' +
  '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:text-sm ' +
  '[&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_hr]:border-border';

interface TextNode {
  type: string;
  value?: string;
  children?: TextNode[];
}

/**
 * Shows a typed line break as one, also in a list. Code keeps its value
 * outside `text` nodes, so it is left as typed.
 */
const remarkTypedBreaks = () => (tree: TextNode) => {
  const visit = (node: TextNode) => {
    node.children = node.children?.flatMap((child) => {
      if (child.type !== 'text') {
        visit(child);
        return [child];
      }
      return (child.value ?? '')
        .split('\n')
        .flatMap((value, i) => [
          ...(i > 0 ? [{ type: 'break' }] : []),
          ...(value ? [{ type: 'text', value }] : []),
        ]);
    });
  };
  visit(tree);
};

/**
 * A post's or comment's Markdown, with each `@handle` linked to its profile.
 * No pictures or HTML; anything else shows as its text.
 */
export const SocialText = ({ children }: { children: string }) => (
  <div className={SOCIAL_TEXT_CLASS}>
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkTypedBreaks]}
      allowedElements={ALLOWED}
      unwrapDisallowed
      skipHtml
      components={{
        a: ({ href, children: label }) => {
          const handle = mentionedHandle(href);
          return handle ? (
            <Link to={`/social/u/${handle}`}>{label}</Link>
          ) : (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {label}
            </a>
          );
        },
      }}
    >
      {linkMentions(children)}
    </ReactMarkdown>
  </div>
);
