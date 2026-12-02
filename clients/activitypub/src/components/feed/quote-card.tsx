import APAvatar from '../global/ap-avatar';
import React from 'react';
import clsx from 'clsx';
import { PostType, type Quote } from '../../api/activitypub';
import { openLinksInNewTab, sanitizeHtml } from '../../utils/content-formatters';
import { useNavigateWithBasePath } from '@src/hooks/use-navigate-with-base-path';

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
  /** A non-interactive card doesn't link to the quoted post (used in the composer). */
  interactive?: boolean;
}

const QuoteCard: React.FC<QuoteCardProps> = ({ quote, interactive = true }) => {
  const navigate = useNavigateWithBasePath();

  const isSensitive = quote.sensitive || quote.contentWarning !== null;
  const imageUrl = isSensitive ? null : getQuoteImageUrl(quote);

  return (
    <div
      className={clsx(
        'mt-3 min-w-0 rounded-md border border-border-default p-4',
        interactive &&
          'cursor-pointer transition-colors hover:bg-interactive-hover focus-visible:ring-1 focus-visible:ring-focus-ring focus-visible:outline-hidden',
      )}
      data-testid="quote-card"
      {...(interactive
        ? {
            role: 'link',
            tabIndex: 0,
            onClick: (e: React.MouseEvent) => {
              e.stopPropagation();
              navigate(getQuotePath(quote));
            },
            onKeyDown: (e: React.KeyboardEvent) => {
              // Links inside the quoted content handle their own Enter
              if (e.key === 'Enter' && e.target === e.currentTarget) {
                e.stopPropagation();
                navigate(getQuotePath(quote));
              }
            },
          }
        : {})}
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
        <span className="break-anywhere truncate font-semibold text-foreground">
          {quote.author.name}
        </span>
        <span className="truncate text-muted-foreground">{quote.author.handle}</span>
      </div>
      {isSensitive ? (
        <div className="text-muted-foreground" data-testid="quote-card-content-warning">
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
          className="ap-note-content break-anywhere line-clamp-[6] leading-[1.4285714286] tracking-[-0.006em] text-pretty text-foreground [&_p+p]:mt-3"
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
