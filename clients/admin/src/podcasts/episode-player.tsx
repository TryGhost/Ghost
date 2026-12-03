// THROWAWAY PROTOTYPE: the audio header of an episode post. No real audio.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import { formatTime, usePodcastState } from './store';

const BARS = 96;

export function EpisodePlayer({ visibility }: { visibility: string | null | undefined }) {
  const { show, episodeNumber, durationSeconds, previewMinutes } = usePodcastState();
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

  const gated = !!visibility && visibility !== 'public';
  const previewSeconds = Math.min(previewMinutes * 60, durationSeconds);
  const previewShare = gated ? previewSeconds / durationSeconds : 1;
  const playedShare = position / durationSeconds;
  const audience =
    visibility === 'members'
      ? 'members'
      : visibility === 'tiers'
        ? 'selected tiers'
        : 'paid members';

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
            dispatch-ep{episodeNumber}-final.mp3 · 58.4 MB
          </Text>
        </Stack>
        <Text className="shrink-0 font-mono" size="sm" tone="secondary">
          {formatTime(position)} / {formatTime(durationSeconds)}
        </Text>
        <Button size="sm" type="button" variant="outline">
          Replace
        </Button>
      </Inline>

      <div className="relative">
        <div
          className="flex h-14 cursor-pointer items-center gap-[2px]"
          role="presentation"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            setPosition(((event.clientX - box.left) / box.width) * durationSeconds);
          }}
        >
          {bars.map(({ id, share, height }) => {
            return (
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
            );
          })}
        </div>
        {gated && previewSeconds > 0 && previewSeconds < durationSeconds ? (
          <div
            className="pointer-events-none absolute -inset-y-1 w-px bg-foreground"
            style={{ left: `${previewShare * 100}%` }}
          >
            <span className="absolute -top-2 left-1/2 flex size-5 -translate-x-1/2 -translate-y-full items-center justify-center rounded-full bg-foreground text-background">
              <LucideIcon.Lock className="size-3" />
            </span>
          </div>
        ) : null}
      </div>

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
    </Stack>
  );
}
