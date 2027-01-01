import { useListNow } from '@/shared/list-clock-context';
import { formatListDate } from '@/shared/list-date';
import { formatPostTime } from '@/posts/list/post-time';
import { getPostDate, getPostDateTooltip, getPostStatusDetail } from '@/posts/list/post-row-copy';
import type { PostListItem } from '@/posts/list/hooks/use-posts-list';

export function PostListDate({ post, timezone }: { post: PostListItem; timezone?: string }) {
  const now = useListNow();
  const scheduled = post.status === 'scheduled';
  const date = scheduled ? post.published_at : getPostDate(post);
  if (!date) {
    return null;
  }
  const label = scheduled
    ? formatPostTime(date, { timezone, now, compact: true })
    : formatListDate(date, { timezone, now });
  return (
    <time
      className="relative z-10 text-[11px] leading-4 font-medium tracking-wide uppercase tabular-nums"
      dateTime={date}
      title={
        scheduled
          ? 'Scheduled ' + getPostStatusDetail(post, { timezone, now })
          : getPostDateTooltip(post, { timezone, now })
      }
    >
      {label}
    </time>
  );
}
