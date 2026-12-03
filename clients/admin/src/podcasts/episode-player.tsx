// THROWAWAY PROTOTYPE: the media header of an episode post. A new episode starts
// with a place to record or upload; once it has media it shows a player. Nothing
// is recorded or uploaded.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Dropzone,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { formatTime, setPodcastState, usePodcastState } from './store';

const BARS = 96;
const ACCEPT = {
  'audio/*': ['.mp3', '.wav', '.m4a', '.aac'],
  'video/*': ['.mp4', '.mov', '.webm'],
};

type Recording = 'audio' | 'video' | null;

function audienceOf(visibility: string | null | undefined): string {
  if (visibility === 'members') {
    return 'members';
  }
  return visibility === 'tiers' ? 'selected tiers' : 'paid members';
}

/** Step one of a new episode: record it here, or bring a file. */
function EpisodeUpload({ onRecord }: { onRecord: (kind: 'audio' | 'video') => void }) {
  return (
    <Dropzone
      accept={ACCEPT}
      className="mb-8 py-12"
      data-testid="episode-upload"
      inputAriaLabel="Upload an episode"
      onDropAccepted={(files) => {
        const file = files[0];
        if (file) {
          setPodcastState({
            media: file.type.startsWith('video/') ? 'video' : 'audio',
            fileName: file.name,
          });
        }
      }}
    >
      {({ open }) => (
        <Stack align="center" gap="md">
          <LucideIcon.CloudUpload className="size-8" />
          <Stack align="center" gap="xs">
            <Text className="text-foreground" weight="semibold">
              Add your episode
            </Text>
            <Text size="sm" tone="secondary">
              Drag an audio or video file here, or record one now
            </Text>
          </Stack>
          {/* The buttons act for themselves; a click elsewhere in the area opens the file picker. */}
          <Inline gap="sm" role="presentation" onClick={(event) => event.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline">
                  <span className="size-2 rounded-full bg-state-danger" />
                  Record
                  <LucideIcon.ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => onRecord('audio')}>
                  <LucideIcon.Mic /> Record audio
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onRecord('video')}>
                  <LucideIcon.Video /> Record video
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button type="button" onClick={open}>
              Select file
            </Button>
          </Inline>
          <Text size="xs" tone="secondary">
            MP3, WAV, M4A, MP4 or MOV
          </Text>
        </Stack>
      )}
    </Dropzone>
  );
}

/** A recording in progress. The timer runs, but nothing is captured. */
function EpisodeRecording({
  kind,
  onStop,
  onCancel,
}: {
  kind: 'audio' | 'video';
  onStop: () => void;
  onCancel: () => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed((current) => current + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Stack
      align="center"
      className={cn(
        'mb-8 rounded-xl border border-border-default p-8',
        kind === 'video' ? 'aspect-video justify-center bg-foreground' : 'bg-surface-elevated',
      )}
      data-testid="episode-recording"
      gap="md"
    >
      {kind === 'video' ? (
        <LucideIcon.Video className="size-10 text-background/60" />
      ) : (
        <LucideIcon.Mic className="size-8 text-text-secondary" />
      )}
      <Inline align="center" gap="sm">
        <span className="size-2.5 animate-pulse rounded-full bg-state-danger" />
        <Text className={cn('font-mono', kind === 'video' && 'text-background')} weight="medium">
          Recording {kind} · {formatTime(elapsed)}
        </Text>
      </Inline>
      <Inline gap="sm">
        <Button
          type="button"
          variant={kind === 'video' ? 'secondary' : 'outline'}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="button" variant="destructive" onClick={onStop}>
          <LucideIcon.Square />
          Stop and use recording
        </Button>
      </Inline>
    </Stack>
  );
}

export function EpisodePlayer({ visibility }: { visibility: string | null | undefined }) {
  const { show, episodeNumber, durationSeconds, previewMinutes, media, fileName } =
    usePodcastState();
  const [recording, setRecording] = useState<Recording>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const frame = useRef(0);

  // A fixed, natural-looking waveform.
  const bars = useMemo(
    () =>
      Array.from({ length: BARS }, (_, i) => {
        const wave = Math.sin(i * 0.35) * 0.25 + Math.sin(i * 1.7) * 0.2 + Math.sin(i * 0.09) * 0.2;
        return {
          id: `bar-${i}`,
          share: i / BARS,
          height: Math.max(0.18, Math.min(1, 0.55 + wave)),
        };
      }),
    [],
  );

  useEffect(() => {
    if (!playing) {
      return;
    }
    let last = performance.now();
    const tick = (now: number) => {
      // Plays 20x faster than real time so a demo shows progress.
      setPosition((current) => {
        const next = current + ((now - last) / 1000) * 20;
        last = now;
        if (next >= durationSeconds) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, durationSeconds]);

  if (recording) {
    return (
      <EpisodeRecording
        kind={recording}
        onCancel={() => setRecording(null)}
        onStop={() => {
          setPodcastState({
            media: recording,
            fileName: recording === 'video' ? 'Recording.mp4' : 'Recording.m4a',
          });
          setRecording(null);
        }}
      />
    );
  }

  if (media === 'none') {
    return <EpisodeUpload onRecord={setRecording} />;
  }

  const gated = !!visibility && visibility !== 'public';
  const previewSeconds = Math.min(previewMinutes * 60, durationSeconds);
  const previewShare = gated ? previewSeconds / durationSeconds : 1;
  const playedShare = position / durationSeconds;
  const audience = audienceOf(visibility);
  const showsLock = gated && previewSeconds > 0 && previewSeconds < durationSeconds;
  const seek = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPosition(((event.clientX - box.left) / box.width) * durationSeconds);
  };
  const replace = () => {
    setPlaying(false);
    setPosition(0);
    setPodcastState({ media: 'none' });
  };

  const accessNote = (
    <Inline align="center" gap="sm">
      {gated ? (
        <>
          <LucideIcon.Lock className="size-3.5 text-text-secondary" />
          <Text size="sm" tone="secondary">
            {previewSeconds > 0
              ? `Free preview ends at ${formatTime(previewSeconds)}, then ${audience} only`
              : `No free preview. The full episode is for ${audience} only`}
          </Text>
        </>
      ) : (
        <>
          <LucideIcon.Globe className="size-3.5 text-text-secondary" />
          <Text size="sm" tone="secondary">
            The full episode is free for everyone
          </Text>
        </>
      )}
    </Inline>
  );

  const lockMarker = showsLock ? (
    <div
      className="pointer-events-none absolute -inset-y-1 w-px bg-foreground"
      style={{ left: `${previewShare * 100}%` }}
    >
      <span className="absolute -top-2 left-1/2 flex size-5 -translate-x-1/2 -translate-y-full items-center justify-center rounded-full bg-foreground text-background">
        <LucideIcon.Lock className="size-3" />
      </span>
    </div>
  ) : null;

  if (media === 'video') {
    return (
      <Stack
        className="mb-8 overflow-hidden rounded-xl border border-border-default bg-surface-elevated"
        data-testid="episode-player"
        gap="none"
      >
        <div className="relative flex aspect-video items-center justify-center bg-foreground">
          <Button
            aria-label={playing ? 'Pause' : 'Play'}
            className="size-14 rounded-full"
            size="icon"
            type="button"
            variant="secondary"
            onClick={() => setPlaying((current) => !current)}
          >
            {playing ? <LucideIcon.Pause /> : <LucideIcon.Play />}
          </Button>
          <Text className="absolute top-3 left-4 text-background/80" size="sm">
            {show.name} · Episode {episodeNumber}
          </Text>
        </div>
        <Stack className="p-5" gap="md">
          <Inline align="center" gap="md">
            <Text className="min-w-0 flex-1 truncate" size="sm" weight="medium">
              {fileName}
            </Text>
            <Text className="shrink-0 font-mono" size="sm" tone="secondary">
              {formatTime(position)} / {formatTime(durationSeconds)}
            </Text>
            <Button size="sm" type="button" variant="outline" onClick={replace}>
              Replace
            </Button>
          </Inline>
          <div className="relative mt-4">
            <div
              className="relative h-1.5 cursor-pointer overflow-hidden rounded-full bg-foreground/15"
              role="presentation"
              onClick={seek}
            >
              <div
                className="absolute inset-y-0 left-0 bg-foreground/45"
                style={{ width: `${previewShare * 100}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 bg-foreground"
                style={{ width: `${playedShare * 100}%` }}
              />
            </div>
            {lockMarker}
          </div>
          {accessNote}
          <Text size="sm" tone="secondary">
            Also goes to the podcast feed as audio, for listeners in podcast apps
          </Text>
        </Stack>
      </Stack>
    );
  }

  return (
    <Stack
      className="mb-8 rounded-xl border border-border-default bg-surface-elevated p-5"
      data-testid="episode-player"
      gap="md"
    >
      <Inline align="center" gap="md">
        <Button
          aria-label={playing ? 'Pause' : 'Play'}
          className="size-11 shrink-0 rounded-full"
          size="icon"
          type="button"
          onClick={() => setPlaying((current) => !current)}
        >
          {playing ? <LucideIcon.Pause /> : <LucideIcon.Play />}
        </Button>
        <Stack className="min-w-0 flex-1" gap="none">
          <Text className="truncate" size="sm" tone="secondary">
            {show.name} · Episode {episodeNumber}
          </Text>
          <Text className="truncate" size="sm" weight="medium">
            {fileName}
          </Text>
        </Stack>
        <Text className="shrink-0 font-mono" size="sm" tone="secondary">
          {formatTime(position)} / {formatTime(durationSeconds)}
        </Text>
        <Button size="sm" type="button" variant="outline" onClick={replace}>
          Replace
        </Button>
      </Inline>

      <div className="relative">
        <div
          className="flex h-14 cursor-pointer items-center gap-[2px]"
          role="presentation"
          onClick={seek}
        >
          {bars.map(({ id, share, height }) => (
            <div
              key={id}
              className={cn(
                'flex-1 rounded-full',
                share < playedShare
                  ? 'bg-foreground'
                  : share < previewShare
                    ? 'bg-foreground/45'
                    : 'bg-foreground/15',
              )}
              style={{ height: `${height * 100}%` }}
            />
          ))}
        </div>
        {lockMarker}
      </div>

      {accessNote}
    </Stack>
  );
}
