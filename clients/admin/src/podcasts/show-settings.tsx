// THROWAWAY PROTOTYPE: settings for one show. Deliberately neutral about whether this
// is a core settings screen or an app's page.
import React from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Textarea,
} from '@tryghost/shade/components';
import { Box, Container, Inline, Stack, Text } from '@tryghost/shade/primitives';
import { PageHeader } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';
import { MOCK_EPISODES, MOCK_TIERS, setShow, usePodcastState } from './store';

function CopyRow({ value }: { value: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Inline gap="sm">
      <Input className="font-mono" value={value} readOnly />
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          void navigator.clipboard?.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </Inline>
  );
}

const ShowSettings: React.FC = () => {
  const navigate = useNavigate();
  const { show, episodeNumber } = usePodcastState();

  const toggleTier = (tier: string) =>
    setShow({
      privateTiers: show.privateTiers.includes(tier)
        ? show.privateTiers.filter((name) => name !== tier)
        : [...show.privateTiers, tier],
    });

  return (
    <Box className="size-full overflow-y-auto">
      <Container className="pb-16" size="page">
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <PageHeader.Title>
              <span className="inline-flex items-baseline gap-2">
                {show.name}
                <Badge variant="secondary">Podcast</Badge>
              </span>
            </PageHeader.Title>
          </PageHeader.Left>
          <PageHeader.Actions>
            <PageHeader.ActionGroup>
              <Button onClick={() => navigate('/editor/post')}>
                <LucideIcon.Plus />
                New episode
              </Button>
            </PageHeader.ActionGroup>
          </PageHeader.Actions>
        </PageHeader>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Stack gap="lg">
            <Card>
              <CardHeader>
                <CardTitle>Show details</CardTitle>
                <CardDescription>How the show appears in podcast apps</CardDescription>
              </CardHeader>
              <CardContent>
                <Stack gap="lg">
                  <Inline align="start" gap="lg">
                    <Stack gap="sm">
                      <Label>Artwork</Label>
                      <div className="flex size-28 items-center justify-center rounded-lg bg-foreground text-background">
                        <LucideIcon.Podcast className="size-10" />
                      </div>
                      <Button size="sm" type="button" variant="outline">
                        Replace
                      </Button>
                    </Stack>
                    <Stack className="min-w-0 flex-1" gap="md">
                      <Stack gap="sm">
                        <Label htmlFor="show-name">Name</Label>
                        <Input
                          id="show-name"
                          value={show.name}
                          onChange={(event) => setShow({ name: event.target.value })}
                        />
                      </Stack>
                      <Stack gap="sm">
                        <Label htmlFor="show-author">Author</Label>
                        <Input
                          id="show-author"
                          value={show.author}
                          onChange={(event) => setShow({ author: event.target.value })}
                        />
                      </Stack>
                    </Stack>
                  </Inline>
                  <Stack gap="sm">
                    <Label htmlFor="show-description">Description</Label>
                    <Textarea
                      id="show-description"
                      rows={3}
                      value={show.description}
                      onChange={(event) => setShow({ description: event.target.value })}
                    />
                  </Stack>
                  <Stack gap="sm">
                    <Label htmlFor="show-category">Category</Label>
                    <Input
                      id="show-category"
                      value={show.category}
                      onChange={(event) => setShow({ category: event.target.value })}
                    />
                  </Stack>
                </Stack>
              </CardContent>
            </Card>
          </Stack>

          <Stack gap="lg">
            <Card>
              <CardHeader>
                <CardTitle>Public feed</CardTitle>
                <CardDescription>
                  Submit this once to Apple Podcasts, Spotify and other directories
                </CardDescription>
              </CardHeader>
              <CardContent>
                <CopyRow value={show.publicFeedUrl} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Private member feeds</CardTitle>
                <CardDescription>
                  Each member in these tiers gets their own feed link, in their account and in
                  episode emails
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Stack gap="md">
                  {MOCK_TIERS.map((tier) => (
                    <Inline key={tier} align="center" gap="sm">
                      <Checkbox
                        checked={show.privateTiers.includes(tier)}
                        id={`tier-${tier}`}
                        onCheckedChange={() => toggleTier(tier)}
                      />
                      <Label htmlFor={`tier-${tier}`}>{tier}</Label>
                    </Inline>
                  ))}
                  <Text size="sm" tone="secondary">
                    <span className="font-mono">1,204</span> members have a private feed ·{' '}
                    <span className="font-mono">812</span> have added it to a podcast app
                  </Text>
                </Stack>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Episodes</CardTitle>
                <CardDescription>Every episode is a post</CardDescription>
              </CardHeader>
              <CardContent>
                <Stack gap="none">
                  <Inline
                    align="center"
                    className="border-b border-border-default py-3"
                    gap="md"
                    justify="between"
                  >
                    <Stack className="min-w-0" gap="none">
                      <Text className="truncate" weight="medium">
                        {episodeNumber}. Draft episode
                      </Text>
                      <Text size="sm" tone="secondary">
                        Draft
                      </Text>
                    </Stack>
                    <Text className="font-mono" size="sm" tone="secondary">
                      42:18
                    </Text>
                  </Inline>
                  {MOCK_EPISODES.map((episode) => (
                    <Inline
                      key={episode.number}
                      align="center"
                      className="border-b border-border-default py-3 last:border-b-0"
                      gap="md"
                      justify="between"
                    >
                      <Stack className="min-w-0" gap="none">
                        <Text className="truncate" weight="medium">
                          {episode.number}. {episode.title}
                        </Text>
                        <Text size="sm" tone="secondary">
                          {episode.published} · {episode.access}
                        </Text>
                      </Stack>
                      <Text className="font-mono" size="sm" tone="secondary">
                        {episode.duration}
                      </Text>
                    </Inline>
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Stack>
        </div>
      </Container>
    </Box>
  );
};

export default ShowSettings;
