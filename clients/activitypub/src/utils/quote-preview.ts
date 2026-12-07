import getHandle from './get-handle';
import { PostType, type Quote } from '../api/activitypub';
import type { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import type { ObjectWithReplyContext } from './reply-context';

/**
 * Whether the backend that served this object supports quote posts. Backends
 * with support always include `quote` (null when nothing is quoted); older
 * ones omit the key.
 */
export function backendSupportsQuotes(object: Pick<ObjectWithReplyContext, 'quote'>): boolean {
  return object.quote !== undefined;
}

/** Only notes and articles can be quoted, whoever wrote them. */
export function isQuotable(object: Pick<ObjectWithReplyContext, 'type'>): boolean {
  return object.type === 'Note' || object.type === 'Article';
}

/**
 * Builds the `Quote` shown in the composer from a post the app has already
 * loaded, so the preview matches how the quote will look once posted.
 */
export function buildQuotePreview(object: ObjectWithReplyContext, actor: ActorProperties): Quote {
  const attachments = Array.isArray(object.attachment)
    ? object.attachment
    : object.attachment
      ? [object.attachment]
      : [];
  const featureImageUrl = typeof object.image === 'string' ? object.image : object.image?.url;

  return {
    id: object.id,
    type: object.type === 'Article' ? PostType.Article : PostType.Note,
    title: object.name || null,
    excerpt: object.preview?.content || object.summary || null,
    content: object.content,
    url: object.url ?? null,
    sensitive: object.sensitive ?? false,
    contentWarning: object.contentWarning ?? null,
    featureImageUrl: featureImageUrl || null,
    publishedAt: object.published ?? null,
    attachments: attachments.map((attachment) => ({
      type: attachment.type,
      mediaType: attachment.mediaType ?? '',
      name: attachment.name ?? '',
      url: attachment.url,
    })),
    author: {
      name: actor.name,
      handle: getHandle(actor),
      url: actor.url || actor.id || '',
      avatarUrl: actor.icon?.url || actor.avatarUrl || null,
    },
  };
}
