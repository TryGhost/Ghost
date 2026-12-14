import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { formatPostListDate, formatPostTime } from '@/posts/list/post-time';
import { getPostDate, getPostDateTooltip, getPostStatusDetail } from '@/posts/list/post-row-copy';
import type { PostListItem } from '@/posts/list/hooks/use-posts-list';

const Clock = createContext<Date | undefined>(undefined);

// One timer for the entire list. Only the date labels subscribe to it.
export function PostListClock({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [now, setNow] = useState<Date>();
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  return <Clock.Provider value={now}>{children}</Clock.Provider>;
}

export function PostListDate({ post, timezone }: { post: PostListItem; timezone?: string }) {
  const now = useContext(Clock);
  const scheduled = post.status === 'scheduled';
  const date = scheduled ? post.published_at : getPostDate(post);
  if (!date) {
    return null;
  }
  const label = scheduled
    ? formatPostTime(date, { timezone, now, compact: true })
    : formatPostListDate(date, { timezone, now });
  return (
    <time
      className="relative z-10 text-[11px] leading-4 font-medium tracking-wide text-foreground/60 uppercase tabular-nums"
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
