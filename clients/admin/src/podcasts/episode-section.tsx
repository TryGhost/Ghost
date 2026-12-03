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
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { Link } from '@tryghost/admin-x-framework';
import { setPodcastState, usePodcastState } from './store';

const PREVIEW_OPTIONS = [0, 2, 5, 10, 15, 20];

export function EpisodeSection({ visibility }: { visibility: string | null | undefined }) {
  const showId = useId();
  const numberId = useId();
  const previewId = useId();
  const { show, episodeShowId, episodeNumber, previewMinutes } = usePodcastState();
  const gated = !!visibility && visibility !== 'public';

  return (
    <Stack className="px-5 py-4" gap="md">
      <Inline align="center" justify="between">
        <Text size="sm" tone="secondary" weight="semibold">
          Episode
        </Text>
        {episodeShowId ? (
          <Link className="text-sm text-text-secondary underline" to="/podcasts">
            Show settings
          </Link>
        ) : null}
      </Inline>
      <Stack gap="sm">
        <Label htmlFor={showId}>Podcast</Label>
        <Select
          value={episodeShowId ?? 'none'}
          onValueChange={(value) =>
            setPodcastState({ episodeShowId: value === 'none' ? null : value })
          }
        >
          <SelectTrigger id={showId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Not an episode</SelectItem>
            <SelectItem value={show.id}>{show.name}</SelectItem>
          </SelectContent>
        </Select>
      </Stack>
      {episodeShowId ? (
        <>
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
