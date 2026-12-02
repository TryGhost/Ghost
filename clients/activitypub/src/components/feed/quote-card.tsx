import APAvatar from '../global/ap-avatar';
import React from 'react';
import { PostType, type Quote } from '../../api/activitypub';
import { openLinksInNewTab, sanitizeHtml } from '../../utils/content-formatters';
import { useNavigateWithBasePath } from '@src/hooks/use-navigate-with-base-path';

/** Path of the quoted post inside the app. */
export function getQuotePath(quote: Quote): string {
  const base = quote.type === PostType.Article ? 'reader' : 'notes';
  return `/${base}/${encodeURIComponent(quote.id)}`;
}

function getQuoteImageUrl(quote: Quote): string | null {
  if (quote.type === PostType.Article) {
    return quote.featureImageUrl;
  }

  const image = quote.attachments.find((attachment) => attachment.mediaType.startsWith('image/'));
  return image?.url ?? null;
}

interface QuoteCardProps {
  quote: Quote;
}

const QuoteCard: React.FC<QuoteCardProps> = ({ quote }) => {
  const navigate = useNavigateWithBasePath();

  const isSensitive = quote.sensitive || quote.contentWarning !== null;
  const imageUrl = isSensitive ? null : getQuoteImageUrl(quote);

  return (
    <div
      className="mt-3 cursor-pointer rounded-md border border-gray-200 p-4 transition-colors hover:bg-gray-100 dark:border-gray-950 dark:hover:bg-gray-950"
      data-testid="quote-card"
      role="link"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        navigate(getQuotePath(quote));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.stopPropagation();
          navigate(getQuotePath(quote));
        }
      }}
    >
      <div className="mb-2 flex min-w-0 items-center gap-2">
        <APAvatar
          author={{
            icon: { url: quote.author.avatarUrl ?? '' },
            name: quote.author.name,
            handle: quote.author.handle,
          }}
          size="2xs"
        />
        <span className="break-anywhere truncate font-semibold dark:text-white">
          {quote.author.name}
        </span>
        <span className="truncate text-gray-700 dark:text-gray-600">{quote.author.handle}</span>
      </div>
      {isSensitive ? (
        <div className="text-gray-700 dark:text-gray-600" data-testid="quote-card-content-warning">
          {quote.contentWarning || 'Sensitive content'}
        </div>
      ) : quote.type === PostType.Article ? (
        <>
          {quote.title && (
            <div className="break-anywhere line-clamp-2 leading-tight font-semibold tracking-tight text-pretty">
              {quote.title}
            </div>
          )}
          {quote.excerpt && (
            <div className="break-anywhere mt-1 line-clamp-3 leading-[1.4em]">{quote.excerpt}</div>
          )}
        </>
      ) : (
        <div
          dangerouslySetInnerHTML={{
            __html: sanitizeHtml(openLinksInNewTab(quote.content || '') ?? ''),
          }}
          className="ap-note-content break-anywhere line-clamp-[6] leading-[1.4285714286] tracking-[-0.006em] text-pretty text-gray-900 dark:text-gray-300 [&_p+p]:mt-3"
          data-testid="quote-card-content"
          onClick={(e) => {
            const target = e.target as HTMLElement;
            if (target.closest('a')) {
              e.stopPropagation();
            }
          }}
        />
      )}
      {imageUrl && (
        <img
          alt=""
          className="mt-3 max-h-60 w-full rounded-sm object-cover"
          loading="lazy"
          src={imageUrl}
        />
      )}
    </div>
  );
};

export default QuoteCard;
