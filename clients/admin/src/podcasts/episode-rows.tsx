// THROWAWAY PROTOTYPE: mock episode rows, shared by both core concepts' lists.
import { Button } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import { Link } from '@tryghost/admin-x-framework';
import {
  MOCK_EPISODES,
  setAccessAppliedFor,
  setEditorOrigin,
  setPendingEpisodeTitle,
  setPodcastState,
  usePodcastState,
} from './store';
import { ShowArt } from './show-art';

/**
 * `origin` is the list these rows sit in, which the editor's back button returns to.
 * `showIds` narrows the rows to those shows.
 */
export function EpisodeRows({
  origin,
  showIds,
  statuses,
}: {
  origin: string;
  showIds?: string[];
  /** Post statuses to keep, as the Posts type filter names them. */
  statuses?: string[];
}) {
  const { shows } = usePodcastState();
  const rows = MOCK_EPISODES.filter(
    (episode) =>
      (!showIds?.length || showIds.includes(episode.showId)) &&
      (!statuses?.length || statuses.includes(episode.status.toLowerCase())),
  ).map((episode) => ({
    ...episode,
    key: `${episode.showId}-${episode.number}`,
    name: episode.title,
    title: `Ep. ${episode.number}: ${episode.title} (${episode.duration})`,
    date: episode.status === 'Draft' ? 'a few minutes ago' : episode.published,
    showName: shows.find((show) => show.id === episode.showId)?.name ?? '',
  }));

  return (
    <ul className="border-t border-border-default" data-testid="episodes-list">
      {rows.map((row) => (
        <li key={row.key} className="group border-b border-border-default hover:bg-table-row-hover">
          <Link
            className="flex items-center gap-4 px-2 py-4 no-underline"
            to="/editor/post"
            onClick={() => {
              setEditorOrigin(origin);
              setAccessAppliedFor(null);
              setPendingEpisodeTitle(`Ep. ${row.number}: ${row.name}`);
              // An existing episode already has its audio.
              setPodcastState({
                media: 'audio',
                fileName: 'dispatch-ep48-final.mp3',
                episodeShowId: row.showId,
                episodeNumber: row.number,
              });
            }}
          >
            <ShowArt
              className="size-[50px] rounded-sm lg:size-[62.5px]"
              show={{ id: row.showId, name: row.showName }}
            />
            <Stack className="min-w-0 flex-1" gap="xs">
              <Text className="truncate" weight="semibold">
                {row.title}
              </Text>
              <Text className="truncate" size="sm" tone="secondary">
                {['By Jamie Larson', `in ${row.showName}`, row.date].join(' - ')}
              </Text>
              <Text
                className={row.status === 'Draft' ? 'text-pink' : 'text-muted-foreground'}
                size="sm"
                weight={row.status === 'Draft' ? 'medium' : 'regular'}
              >
                {row.status}
              </Text>
            </Stack>
            {/* Laid out as the Posts row is: a figure with its icon, then the edit action. */}
            <span
              aria-label={row.downloads ? `Downloads: ${row.downloads}` : undefined}
              className="min-w-16 shrink-0 max-[1200px]:hidden"
              title="Downloads"
            >
              {row.downloads ? (
                <Inline align="center" gap="xs" justify="end">
                  <LucideIcon.Download
                    className="size-4 shrink-0 text-muted-foreground"
                    strokeWidth={1.5}
                  />
                  <Text className="font-mono" size="sm">
                    {row.downloads}
                  </Text>
                </Inline>
              ) : null}
            </span>
            <Button
              className="ms-8 shrink-0 text-muted-foreground group-hover:border group-hover:bg-background group-hover:text-foreground"
              size="icon"
              variant="ghost"
              asChild
            >
              <span aria-hidden="true">
                <LucideIcon.Pen />
              </span>
            </Button>
          </Link>
        </li>
      ))}
    </ul>
  );
}
