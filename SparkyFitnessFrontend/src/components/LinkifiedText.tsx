import { splitTextLinks } from '@workspace/shared';

interface LinkifiedTextProps {
  text: string;
}

/**
 * Plain text with its http(s) addresses as links that open in a new tab
 * (#3511). A click on a link never reaches a clickable parent such as a
 * search result row.
 */
export function LinkifiedText({ text }: LinkifiedTextProps) {
  return (
    <>
      {splitTextLinks(text).map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 dark:text-blue-400 underline break-all"
            onClick={(event) => event.stopPropagation()}
          >
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </>
  );
}
