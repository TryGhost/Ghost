import { cn, LucideIcon } from '@tryghost/shade/utils';
import { useCallback, useState } from 'react';
import { useDebounce } from 'use-debounce';
import { escapeNqlString } from '@tryghost/nql-string';
import { useBrowseTags, type Tag } from '@tryghost/admin-x-framework/api/tags';
import { ChipPicker, OptionLabel } from '@/shared/pickers/chip-picker';
import {
  canCreateTag,
  isInternalTag,
  normalizeTagName,
  sameTag,
  rankTags,
  tagKey,
  tagName,
  type PickedTag,
  type TagLike,
} from '@/shared/tags/tag-selection';

const SEARCH_DEBOUNCE_MS = 250;
const TAG_PAGE_LIMIT = '100';
const PREFIX_LIMIT = '20';
const NO_TAGS: Tag[] = [];

interface TagPickerProps {
  selected: ReadonlyArray<TagLike>;
  onAdd: (tag: PickedTag) => void;
  onRemove: (key: string) => void;
  /** Lets the chips be dragged into a new order, handed back whole. */
  onReorder?: (next: TagLike[]) => void;
  /** The accessible name of the field and of the list it opens. */
  inputLabel: string;
  /** Ties the input to a visible label the caller renders. */
  inputId?: string;
  disabled?: boolean;
  /** Leaves the selected tags out of the list rather than listing them ticked. */
  hideSelected?: boolean;
  /** Holds the read until the list is first opened, so a field never opened reads nothing. */
  deferSearch?: boolean;
  requestOptions?: { sessionExpiryRedirect?: boolean };
  defaultErrorHandler?: boolean;
  /** Reports what is typed, for a caller that must know there is work to lose. */
  onSearchChange?: (search: string) => void;
  maxLength?: number;
  testIds?: { field?: string; input?: string; list?: string; chip?: string };
  /** Extra classes for every chip, on top of the internal-tag styling. */
  chipClassName?: string;
}

/**
 * The tag picker, shared by the editor's settings sidebar and the posts list's
 * bulk "Add tags": the site's tags read from the server as the writer types,
 * with what is typed offered as a new tag when nothing already carries it.
 */
export function TagPicker({
  selected,
  onAdd,
  onRemove,
  onReorder,
  inputLabel,
  inputId,
  disabled = false,
  hideSelected = false,
  deferSearch = false,
  requestOptions,
  defaultErrorHandler,
  onSearchChange,
  maxLength,
  testIds,
  chipClassName,
}: TagPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const term = normalizeTagName(search);
  const [debouncedTerm] = useDebounce(term, SEARCH_DEBOUNCE_MS);

  const { data, isFetching, hasNextPage, fetchNextPage } = useBrowseTags({
    filter: {},
    enabled: deferSearch ? open : undefined,
    defaultErrorHandler,
    requestOptions,
    searchParams: {
      limit: TAG_PAGE_LIMIT,
      order: 'name asc',
      ...(debouncedTerm ? { filter: `tags.name:~${escapeNqlString(debouncedTerm)}` } : {}),
    },
  });
  // The search above lists names that contain the term A to Z, so on a site with
  // many tags an exact match can sit pages down. Names that start with the term
  // put it first, so one small page of them always carries it.
  const prefixEnabled = debouncedTerm !== '' && (!deferSearch || open);
  const {
    data: prefixData,
    isFetching: isFetchingPrefix,
    isError: prefixFailed,
  } = useBrowseTags({
    filter: {},
    enabled: prefixEnabled,
    defaultErrorHandler,
    requestOptions,
    searchParams: {
      limit: PREFIX_LIMIT,
      order: 'name asc',
      filter: `tags.name:~^${escapeNqlString(debouncedTerm)}`,
    },
  });
  // Rows switch only once both searches have answered, so a late answer never moves
  // rows under the highlight, which is a position. Until then the last answered rows
  // stay, narrowed by what is typed, so the list never empties between terms.
  const prefixAnswered = !prefixEnabled || prefixData !== undefined || prefixFailed;
  const answeredContains = data?.tags;
  const answeredPrefix = prefixData?.tags ?? NO_TAGS;
  const [shown, setShown] = useState({ contains: NO_TAGS, prefix: NO_TAGS });
  // The hook keeps an answer's identity between renders, so this runs once per answer.
  if (
    answeredContains &&
    prefixAnswered &&
    (shown.contains !== answeredContains || shown.prefix !== answeredPrefix)
  ) {
    setShown({ contains: answeredContains, prefix: answeredPrefix });
  }
  // Ranked by what is typed now, which the rows are narrowed by during the debounce.
  const tags = rankTags(shown.prefix, shown.contains, term);
  // Paging waits only for the list it pages: a prefix read ending later can leave
  // the row count unchanged, so the picker would never check its end again.
  const containsSettled = !isFetching && term === debouncedTerm;
  // Create waits for both, or a term still being searched would offer to create
  // a tag that already exists.
  const searchSettled = containsSettled && !isFetchingPrefix;

  const handleSearchChange = useCallback(
    (value: string) => {
      setSearch(value);
      onSearchChange?.(value);
    },
    [onSearchChange],
  );

  return (
    <ChipPicker<Tag, TagLike>
      chipClassName={(tag) =>
        cn(
          isInternalTag(tag) &&
            'border-field-chip-internal-border bg-field-chip-internal-surface text-secondary-foreground/70',
          chipClassName,
        ) || undefined
      }
      createRow={{
        offer: (typed, offered) => searchSettled && canCreateTag(typed, offered, selected),
        render: (typed) => (
          <>
            {/* Level with the first line of a label that wraps. */}
            <LucideIcon.Plus className="mt-0.5 size-4 shrink-0 self-start" />
            <OptionLabel>Create “{typed}”</OptionLabel>
          </>
        ),
        onSelect: (typed) => onAdd({ name: typed }),
      }}
      disabled={disabled}
      emptyMessage="No tags found"
      // Names are not unique; the slug, on hover, is what tells two of them
      // apart. A tag typed but not yet saved has none, and so no title.
      getChipTitle={(tag) => tag.slug}
      getKey={tagKey}
      getLabel={tagName}
      getOptionTitle={(tag) => tag.slug}
      hideSelected={hideSelected}
      inputId={inputId}
      inputLabel={inputLabel}
      // Names are not unique, so what makes a row a chip is the id when both carry one.
      isChosen={(tag, chip) => sameTag(chip, tag)}
      matches={(tag, typed) => tagName(tag).toLowerCase().includes(typed.toLowerCase())}
      maxLength={maxLength}
      normalizeTerm={normalizeTagName}
      options={tags}
      placeholder="Select or enter tags..."
      renderOption={(tag, { chosen }) => (
        <>
          <OptionLabel>{tagName(tag)}</OptionLabel>
          {chosen && (
            <LucideIcon.Check className="ms-auto mt-0.5 size-4 shrink-0 self-start text-primary" />
          )}
        </>
      )}
      selected={selected}
      testIds={{
        field: testIds?.field ?? 'tag-picker',
        input: testIds?.input,
        list: testIds?.list,
        chip: testIds?.chip,
      }}
      onAdd={(tag) => onAdd({ id: tag.id, name: tag.name, slug: tag.slug })}
      onEndReached={() => {
        // Paging cancels a read in flight, and before the term is searched it pages the wrong list.
        if (hasNextPage && containsSettled) {
          void fetchNextPage();
        }
      }}
      onOpenChange={setOpen}
      onRemove={onRemove}
      onReorder={onReorder}
      onSearchChange={handleSearchChange}
    />
  );
}
