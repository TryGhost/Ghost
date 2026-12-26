import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import { z } from 'zod';
import segments from '../../../../services/segments';
import { NameTakenError } from '../../../../services/segments/errors';
import {
  MAX_NAME_LENGTH,
  normalizeName,
  type SegmentData,
} from '../../../../services/segments/models';
import {
  type ExportedSegment,
  SavedMemberView,
  savedViewsIn,
  segmentKey,
  segmentsInRows,
} from '../../../../services/segments/saved-member-views';

// Imports a site's segments, which Admin shows as saved member views.
//
// An export holds them in two places. An export from a version that stores segments in a table
// of their own has them as rows under `segments`, and again as entries of the `shared_views`
// setting, beside the posts list's saved views, for older versions to import. An older export
// has them in the setting alone. A segment is read once, from the rows when both places hold
// it, and added through the segments service, so an imported segment follows the rules any new
// segment does.

const ExportedSetting = z.object({ key: z.string(), value: z.unknown() });

const ExportData = z.object({
  segments: z.array(z.unknown()).catch([]),
  settings: z.array(z.unknown()).catch([]),
});

/**
 * A `shared_views` value without its saved member views, which are imported as segments. A
 * value that holds none, or that can't be read as views, is returned as it is.
 */
export function withoutSavedMemberViews(value: unknown): unknown {
  const entries = savedViewsIn(value) ?? [];
  const kept = entries.filter((entry) => !SavedMemberView.safeParse(entry).success);
  return kept.length === entries.length ? value : JSON.stringify(kept);
}

/**
 * The segments in an export file's data, in their order: its rows, then the saved member views
 * that aren't a row's copy in the setting.
 */
function exportedSegments(allDataFromFile: unknown): ExportedSegment[] {
  const data = ExportData.safeParse(allDataFromFile);
  if (!data.success) {
    return [];
  }
  const rows = segmentsInRows(data.data.segments);
  const inRows = new Set(rows.map(segmentKey));
  const views = data.data.settings
    .flatMap((setting) => ExportedSetting.safeParse(setting).data ?? [])
    .filter(({ key }) => key === 'shared_views')
    .flatMap(({ value }) => savedViewsIn(value) ?? [])
    .flatMap((entry) => SavedMemberView.safeParse(entry).data ?? [])
    .filter((view) => !inRows.has(segmentKey(view)));
  return [...rows, ...views];
}

/**
 * The name a segment is imported under: `name` itself for the number 1, and otherwise `name` with
 * the number added, such as "VIP (2)". Either is cut to be no longer than a segment's name can be.
 */
function numbered(name: string, number: number): string {
  const suffix = number === 1 ? '' : ` (${number})`;
  return [...name.trim()].slice(0, MAX_NAME_LENGTH - suffix.length).join('') + suffix;
}

const MAX_TRIES = 100;

function rejection(err: unknown): string {
  if (!(err instanceof errors.ValidationError)) {
    throw err;
  }
  return `Segment was not imported: ${err.message}`;
}

interface ImportProblem {
  message: string;
  help: string;
  context: string;
}

/**
 * The step of a data import that adds the file's segments. It has the shape the data importer
 * drives every step through.
 */
export class SegmentsImporter {
  readonly dataKeyToImport = 'segments';
  readonly options = { requiredImportedData: [], requiredExistingData: [] };
  readonly requiredImportedData = {};
  readonly requiredExistingData = {};
  readonly problems: ImportProblem[] = [];
  readonly errors: unknown[] = [];
  readonly importedData: (SegmentData & { originalSlug: string | undefined })[] = [];
  readonly importedDataToReturn: SegmentData[] = [];

  private readonly toImport: ExportedSegment[];

  constructor(allDataFromFile: unknown) {
    this.toImport = exportedSegments(allDataFromFile);
  }

  async fetchExisting(): Promise<void> {}

  async beforeImport(): Promise<void> {}

  async replaceIdentifiers(): Promise<void> {}

  /**
   * Adds each segment in the file, in the file's order and in the import's transaction.
   *
   * A segment that can't be one, such as one with an empty name or a filter that isn't valid NQL,
   * is left out and reported as a problem, and the import goes on. A segment whose name is taken
   * is added with a number, such as "VIP (2)", because nobody can be asked for another name
   * during an import. Every segment whose own name is free keeps it, so a segment only gets a
   * number when the site, or an earlier segment in the file, has its name.
   *
   * A segment keeps the slug it had on the site it was exported from when the segments service
   * accepts it, and gets one the service mints from its name when the site has that slug or a
   * filter can't name a segment by it, as a saved member view, which has no slug, does. A
   * segment added earlier in the import can be minted the slug a later segment of the file had,
   * and that later segment then gets a minted slug too.
   */
  async doImport({ transacting }: { transacting: Knex.Transaction }): Promise<void> {
    if (this.toImport.length === 0) {
      return;
    }
    const ownNames = new Set(this.toImport.map(({ name }) => normalizeName(numbered(name, 1))));
    const existing = await segments.service.browse({}, transacting);
    const taken = {
      names: new Set(existing.map(({ name }) => normalizeName(name))),
      slugs: new Set(existing.map(({ slug }) => slug)),
    };
    for (const segment of this.toImport) {
      await this.add(segment, ownNames, taken, transacting);
    }
  }

  private async add(
    segment: ExportedSegment,
    ownNames: ReadonlySet<string>,
    taken: { names: Set<string>; slugs: Set<string> },
    transacting: Knex.Transaction,
  ): Promise<void> {
    const isFree = (number: number) => {
      const name = normalizeName(numbered(segment.name, number));
      return !taken.names.has(name) && (number === 1 || !ownNames.has(name));
    };
    const slug =
      segment.slug === undefined || taken.slugs.has(segment.slug.toLowerCase())
        ? undefined
        : segment.slug;
    let number = 1;
    for (let tried = 0; tried < MAX_TRIES; tried += 1) {
      while (!isFree(number)) {
        number += 1;
      }
      try {
        const added = await this.addUnder(
          numbered(segment.name, number),
          segment.filter,
          slug,
          transacting,
        );
        taken.names.add(normalizeName(added.name));
        taken.slugs.add(added.slug);
        this.importedData.push({ ...added, originalSlug: segment.slug });
        this.importedDataToReturn.push(added);
        return;
      } catch (err) {
        if (!(err instanceof NameTakenError)) {
          return this.skipped(segment, rejection(err));
        }
      }
      number += 1;
    }
    this.skipped(segment, 'Segment was not imported because no name was free for it.');
  }

  /**
   * Adds a segment under `name`, with `slug`. When the service rejects that slug, the segment is
   * added again without one, for the service to mint.
   */
  private async addUnder(
    name: string,
    filter: string,
    slug: string | undefined,
    transacting: Knex.Transaction,
  ): Promise<SegmentData> {
    if (slug !== undefined) {
      try {
        return await segments.service.add({ actor: null }, { name, filter, slug }, transacting);
      } catch (err) {
        if (!(err instanceof errors.ValidationError && err.property === 'slug')) {
          throw err;
        }
      }
    }
    return segments.service.add({ actor: null }, { name, filter }, transacting);
  }

  private skipped(segment: ExportedSegment, message: string): void {
    this.problems.push({ message, help: 'Segment', context: JSON.stringify(segment) });
  }
}
