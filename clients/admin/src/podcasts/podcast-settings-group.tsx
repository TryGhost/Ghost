// THROWAWAY PROTOTYPE: podcast settings as a section of Settings, in the Email
// group beside Newsletters and built the same way: a list of shows, each opening
// a modal with its own settings. Edits stay in browser memory.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  Checkbox,
  DragIndicator,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  List,
  ListItem,
  ListItemActions,
  ListItemContent,
  NoValueLabel,
  NoValueLabelIcon,
  RowPrimaryAction,
  type SortableItemContainerProps,
  SortableList,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { SettingsModal } from '@tryghost/shade/patterns';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import TopLevelGroup from '@/settings/components/top-level-group';
import {
  addShow,
  editShow,
  MOCK_TIERS,
  moveShow,
  PODCAST_SETTINGS_KEYWORDS,
  setShow,
  type Show,
  usePodcastState,
} from './store';
import { ShowArt } from './show-art';

function CopyRow({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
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

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'podcast'
  );
}

const NEW_SHOW: Show = {
  id: 'new',
  name: '',
  description: '',
  author: 'The Dispatch',
  category: 'News',
  publicFeedUrl: '',
  privateTiers: [],
  status: 'active',
  episodeCount: 0,
  privateFeedMembers: 0,
  downloads: 0,
};

/** One show's settings. Changes are held in a draft until Save, like a newsletter. */
function ShowModal({ show, onClose }: { show: Show; onClose: () => void }) {
  const isNew = show.id === 'new';
  const [draft, setDraft] = useState(show);
  const update = (patch: Partial<Show>) => setDraft((current) => ({ ...current, ...patch }));

  const toggleTier = (tier: string) =>
    update({
      privateTiers: draft.privateTiers.includes(tier)
        ? draft.privateTiers.filter((name) => name !== tier)
        : [...draft.privateTiers, tier],
    });

  const save = () => {
    if (isNew) {
      const id = `${slugify(draft.name)}-${Date.now().toString(36)}`;
      addShow({
        ...draft,
        id,
        name: draft.name || 'Untitled podcast',
        publicFeedUrl: `https://thedispatch.example/podcast/${slugify(draft.name)}/rss/`,
      });
    } else {
      setShow(show.id, draft);
    }
    onClose();
  };

  const archive = () => {
    setShow(show.id, { status: show.status === 'archived' ? 'active' : 'archived' });
    onClose();
  };

  return createPortal(
    <SettingsModal
      leftButton={
        isNew ? undefined : (
          <Button type="button" variant="ghost" onClick={archive}>
            {show.status === 'archived' ? 'Reactivate podcast' : 'Archive podcast'}
          </Button>
        )
      }
      okDisabled={isNew && !draft.name.trim()}
      okLabel={isNew ? 'Create' : 'Save'}
      size="sm"
      testId="podcast-modal"
      title={isNew ? 'Create podcast' : show.name}
      onClose={onClose}
      onOk={save}
    >
      <FieldGroup className="mt-10 gap-8">
        {!isNew && (
          <Inline align="center" gap="md">
            <ShowArt className="size-20 rounded-lg" show={show} />
            <Stack gap="sm">
              <Text size="sm" weight="medium">
                Artwork
              </Text>
              <Button size="sm" type="button" variant="outline">
                Replace
              </Button>
            </Stack>
          </Inline>
        )}

        <Field>
          <FieldLabel htmlFor="podcast-name">Name</FieldLabel>
          <Input
            autoFocus={isNew}
            id="podcast-name"
            placeholder="Weekly conversation"
            value={draft.name}
            onChange={(event) => update({ name: event.target.value })}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="podcast-description">Description</FieldLabel>
          <Textarea
            id="podcast-description"
            rows={3}
            value={draft.description}
            onChange={(event) => update({ description: event.target.value })}
          />
          <FieldDescription>Shown in podcast apps under the name</FieldDescription>
        </Field>

        {!isNew && (
          <>
            <Inline align="start" gap="md">
              <Field className="flex-1">
                <FieldLabel htmlFor="podcast-author">Author</FieldLabel>
                <Input
                  id="podcast-author"
                  value={draft.author}
                  onChange={(event) => update({ author: event.target.value })}
                />
              </Field>
              <Field className="flex-1">
                <FieldLabel htmlFor="podcast-category">Category</FieldLabel>
                <Input
                  id="podcast-category"
                  value={draft.category}
                  onChange={(event) => update({ category: event.target.value })}
                />
              </Field>
            </Inline>

            <Field>
              <FieldLabel>Public feed</FieldLabel>
              <CopyRow value={draft.publicFeedUrl} />
              <FieldDescription>
                Submit this once to Apple Podcasts, Spotify and other directories
              </FieldDescription>
            </Field>
          </>
        )}

        <Stack gap="md">
          <Stack gap="xs">
            <Text size="sm" weight="medium">
              Private member feeds
            </Text>
            <Text size="sm" tone="secondary">
              Each member in these tiers gets their own feed link for this podcast, in their account
              and in episode emails
            </Text>
          </Stack>
          {MOCK_TIERS.map((tier) => (
            <Field key={tier} orientation="horizontal">
              <Checkbox
                checked={draft.privateTiers.includes(tier)}
                id={`podcast-tier-${tier}`}
                onCheckedChange={() => toggleTier(tier)}
              />
              <FieldLabel htmlFor={`podcast-tier-${tier}`}>{tier}</FieldLabel>
            </Field>
          ))}
          {!isNew && show.privateFeedMembers > 0 && (
            <Text size="sm" tone="secondary">
              <span className="font-mono">{formatNumber(show.privateFeedMembers)}</span> members
              have a private feed ·{' '}
              <span className="font-mono">
                {formatNumber(Math.round(show.privateFeedMembers * 0.67))}
              </span>{' '}
              have added it to a podcast app
            </Text>
          )}
        </Stack>
      </FieldGroup>
    </SettingsModal>,
    document.body,
  );
}

const ShowItemContainer: React.FC<Partial<SortableItemContainerProps>> = ({
  id,
  setRef,
  isDragging,
  style,
  children,
  separator,
  ...props
}) => {
  void separator; // not a DragIndicator prop

  const container = (
    <ListItem ref={setRef} className={isDragging ? 'opacity-75' : ''} style={style}>
      <ListItemContent className="flex">
        {(props.dragHandleAttributes || isDragging) && (
          <Inline align="center" className="w-10 shrink-0" data-row-secondary>
            <DragIndicator className="h-10" isDragging={isDragging || false} {...props} />
          </Inline>
        )}
        <RowPrimaryAction asChild>
          <button
            className="flex min-w-0 grow text-left"
            type="button"
            onClick={() => editShow(id ?? null)}
          >
            {children}
          </button>
        </RowPrimaryAction>
      </ListItemContent>
      <ListItemActions>
        <Button size="sm" type="button" variant="ghost" onClick={() => editShow(id ?? null)}>
          Edit
        </Button>
      </ListItemActions>
    </ListItem>
  );

  return isDragging ? <List>{container}</List> : container;
};

const ShowItem: React.FC<{ show: Show }> = ({ show }) => (
  <>
    <div className="grow py-3 pr-6">
      <div className="flex grow flex-col">
        <span className="font-medium">{show.name}</span>
        <span className="mt-0.5 text-sm leading-tight text-muted-foreground">
          {show.description || 'No description'}
        </span>
      </div>
    </div>
    <div className="hidden py-3 pr-6 md:block md:min-w-[11rem]">
      <div className="flex grow flex-col">
        <span className="font-mono">{formatNumber(show.downloads)}</span>
        <span className="mt-0.5 text-sm leading-tight whitespace-nowrap text-muted-foreground">
          Downloads
        </span>
      </div>
    </div>
    <div className="hidden py-3 pr-6 md:block md:min-w-[7rem]">
      <div className="flex grow flex-col">
        <span className="font-mono">{formatNumber(show.episodeCount)}</span>
        <span className="mt-0.5 text-sm leading-tight whitespace-nowrap text-muted-foreground">
          Episodes
        </span>
      </div>
    </div>
  </>
);

/** Active shows can be dragged into order by their grip handle, as newsletters can. */
function ShowsList({ shows, isSortable }: { shows: Show[]; isSortable?: boolean }) {
  if (!shows.length) {
    return (
      <NoValueLabel>
        <NoValueLabelIcon>
          <LucideIcon.Podcast />
        </NoValueLabelIcon>
        No podcasts found.
      </NoValueLabel>
    );
  }

  if (isSortable) {
    return (
      <SortableList
        container={(props) => <ShowItemContainer {...props} />}
        getItemLabel={(item) => item.name}
        items={shows}
        renderItem={(item) => <ShowItem show={item} />}
        wrapper={List}
        onMove={moveShow}
      />
    );
  }

  return (
    <List>
      {shows.map((show) => (
        <ShowItemContainer key={show.id} id={show.id}>
          <ShowItem show={show} />
        </ShowItemContainer>
      ))}
    </List>
  );
}

export const PodcastSettingsGroup: React.FC<{ keywords?: string[] }> = ({
  keywords = PODCAST_SETTINGS_KEYWORDS,
}) => {
  const { shows, activeShows, editingShowId } = usePodcastState();
  const [selectedTab, setSelectedTab] = useState('active-podcasts');
  const archivedShows = shows.filter((show) => show.status === 'archived');
  const editing =
    editingShowId === 'new' ? NEW_SHOW : shows.find((show) => show.id === editingShowId);

  return (
    <TopLevelGroup
      customButtons={
        <Button
          className="mt-[-5px]"
          size="sm"
          type="button"
          variant="ghost"
          onClick={() => editShow('new')}
        >
          Add podcast
        </Button>
      }
      description="Your shows, their public feeds, and the private feeds members get"
      keywords={keywords}
      navid="podcasts"
      testId="podcasts"
      title="Podcasts"
    >
      <Tabs value={selectedTab} variant="underline" onValueChange={setSelectedTab}>
        <TabsList>
          <TabsTrigger value="active-podcasts">Active</TabsTrigger>
          <TabsTrigger value="archived-podcasts">Archived</TabsTrigger>
        </TabsList>
        <TabsContent value="active-podcasts">
          <ShowsList shows={activeShows} isSortable />
        </TabsContent>
        <TabsContent value="archived-podcasts">
          <ShowsList shows={archivedShows} />
        </TabsContent>
      </Tabs>
      {editing ? (
        <ShowModal key={editing.id} show={editing} onClose={() => editShow(null)} />
      ) : null}
    </TopLevelGroup>
  );
};
