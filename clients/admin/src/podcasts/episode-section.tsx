// THROWAWAY PROTOTYPE: the "Episode" group in the post settings panel.
import { useId } from 'react';
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { Link } from '@tryghost/admin-x-framework';
import { editShow, setPodcastState, usePodcastState } from './store';

const PREVIEW_OPTIONS = [0, 2, 5, 10, 15, 20];

export function EpisodeSection({ visibility }: { visibility: string | null | undefined }) {
  const switchId = useId();
  const showId = useId();
  const numberId = useId();
  const previewId = useId();
  const { show, activeShows, episodeShowId, episodeNumber, previewMinutes } = usePodcastState();
  const gated = !!visibility && visibility !== 'public';

  return (
    <Stack className="px-5 py-4" gap="md">
      <Inline align="center" justify="between">
        <Stack gap="none">
          <Label htmlFor={switchId}>Podcast episode</Label>
          <Text size="sm" tone="secondary">
            Add audio or video and send it to a podcast feed
          </Text>
        </Stack>
        <Switch
          checked={episodeShowId !== null}
          id={switchId}
          onCheckedChange={(checked) =>
            setPodcastState(
              checked
                ? { episodeShowId: show.id, episodeNumber: show.episodeCount + 1, media: 'none' }
                : { episodeShowId: null },
            )
          }
        />
      </Inline>
      {episodeShowId ? (
        <>
          <Stack gap="sm">
            <Inline align="center" justify="between">
              <Label htmlFor={showId}>Podcast</Label>
              <Link
                className="text-sm text-text-secondary underline"
                to="/settings/podcasts"
                onClick={() => editShow(show.id)}
              >
                Show settings
              </Link>
            </Inline>
            <Select
              value={episodeShowId}
              onValueChange={(value) => {
                const next = activeShows.find((entry) => entry.id === value);
                setPodcastState({
                  episodeShowId: value,
                  // Each podcast numbers its own episodes.
                  ...(next ? { episodeNumber: next.episodeCount + 1 } : {}),
                });
              }}
            >
              <SelectTrigger id={showId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {activeShows.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Text size="sm" tone="secondary">
              {show.paidOnly
                ? `${show.name} is for paying members, so post access starts as paid`
                : `${show.name} is open to everyone, so post access starts as public`}
            </Text>
          </Stack>
          <Stack gap="sm">
            <Label htmlFor={numberId}>Episode number</Label>
            <Input
              id={numberId}
              min={1}
              type="number"
              value={episodeNumber}
              onChange={(event) =>
                setPodcastState({ episodeNumber: Number(event.target.value) || 1 })
              }
            />
          </Stack>
          <Stack gap="sm">
            <Label htmlFor={previewId}>Free preview</Label>
            <Select
              disabled={!gated}
              value={String(gated ? previewMinutes : 0)}
              onValueChange={(value) => setPodcastState({ previewMinutes: Number(value) })}
            >
              <SelectTrigger id={previewId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PREVIEW_OPTIONS.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {minutes === 0 ? 'No preview' : `First ${minutes} minutes`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Text size="sm" tone="secondary">
              {gated
                ? 'Who hears the full episode follows post access'
                : 'This post is public, so the whole episode is free'}
            </Text>
          </Stack>
        </>
      ) : null}
    </Stack>
  );
}
