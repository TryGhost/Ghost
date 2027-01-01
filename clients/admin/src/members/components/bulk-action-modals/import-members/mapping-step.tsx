import {
  Button,
  Checkbox,
  DialogFooter,
  DialogDescription,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  rowSurfaceClasses,
} from '@tryghost/shade/components';
import { Stack } from '@tryghost/shade/primitives';
import {
  LabelAutomationNames,
  LabelAutomationRows,
  type LabelAutomationMatch,
  LARGE_LABEL_AUTOMATION_BATCH_SIZE,
  useLabelNameAutomations,
} from '@/automations/api';
import { countImportAutomationRows, csvAutomationLabelNames } from './automation-labels';
import { CreateCustomFieldPopover } from '@/shared/member-custom-fields/create-custom-field-popover';
import {
  memberCustomFieldCsvColumns,
  useCreatableMemberCustomFieldTypes,
} from '@tryghost/admin-x-framework/api/member-custom-fields';
import { matchShape } from '@tryghost/metafield-types/structure';
import { useCustomFieldCreateAttempt } from '@/shared/member-custom-fields/use-custom-field-create-attempt';
import type { CustomFieldValues } from '@/shared/member-custom-fields/custom-field-values';
import { FieldPicker } from '@/members/components/bulk-action-modals/import-members/field-picker';
import { LabelPicker } from '@/members/label-picker';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import {
  MembersFieldMapping,
  columnsOf,
  suggestedFieldName,
  listSuggestionFor,
} from '@/members/components/bulk-action-modals/import-members/mapping';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type FieldTargetGroup } from '@/members/components/bulk-action-modals/import-members/field-targets';
import { type MemberCustomField } from '@tryghost/admin-x-framework/api/member-custom-fields';
import { useFeatureFlag, useHandleError } from '@tryghost/admin-x-framework/hooks';
import { type UseLabelPickerResult } from '@/members/hooks/use-label-picker';

interface ImportLabelAutomationSummaryProps {
  matches: LabelAutomationMatch[];
  large: boolean;
}

function ImportLabelAutomationSummary({ matches, large }: ImportLabelAutomationSummaryProps) {
  if (!matches.length) {
    return null;
  }
  const caveat = large ? ' Large imports can take longer to process.' : '';
  if (matches.length === 1) {
    const { label, automations } = matches[0];
    return (
      <p>
        Importing also starts <LabelAutomationNames automations={automations} /> for members labeled{' '}
        <strong>{label.name}</strong>.{caveat}
      </p>
    );
  }
  const count = new Set(matches.flatMap(({ automations }) => automations.map(({ id }) => id))).size;
  return (
    <Stack gap="lg">
      <p>
        Importing also starts {formatNumber(count)} {count === 1 ? 'automation' : 'automations'} for
        these members.{caveat}
      </p>
      <LabelAutomationRows matches={matches} showAddPrefix={false} />
    </Stack>
  );
}

interface MappingPreviewRow {
  key: string;
  value: string;
  mapTo: string | null;
}

// An import the table refuses to send: why, and which columns are to blame. One value rather
// than two, because a message shown with the wrong rows marked is worse than either alone.
interface IncompleteImport {
  message: string;
  columns: ReadonlySet<string>;
}

interface MappingStepProps {
  status: 'MAPPING' | 'UPLOADING';
  isSubmitting: boolean;
  beginSubmission: () => boolean;
  endSubmission: () => void;
  isConfirming: boolean;
  onConfirmingChange: (confirming: boolean) => void;
  fileData: Record<string, string>[];
  mapping: MembersFieldMapping | null;
  mappingError: string | null;
  showMappingErrors: boolean;
  dataPreviewIndex: number;
  targetGroups: FieldTargetGroup[];
  // Whether custom fields exist for this site at all. Off, no row offers to make one and the
  // create form is unreachable, so the table is a plain mapping of columns onto member fields.
  canCreateCustomFields: boolean;
  labelPicker: UseLabelPickerResult;
  onUpdateMapping: (from: string, to: string | null) => void;
  onFieldCreated: (columnKey: string, column: string | null) => void;
  onDataPreviewIndexChange: (next: number) => void;
  onStartOver: () => void;
  // Whether a column has been switched in or out of the import, which is the one decision
  // this table keeps to itself. Everything else the publisher changes goes through
  // onUpdateMapping, so between them the modal knows if there is anything to lose.
  onColumnsChanged: () => void;
  // Carries what the import should write, column by column. The table is the only thing
  // that knows both the mapping and which columns are in the import, so it says the whole
  // of it rather than handing over a correction to apply.
  onUpload: (importMapping: Record<string, string | null>) => Promise<void>;
}

// A set with one member added or removed, since both halves of the in-or-out decision below
// are held as memberships.
function toggled(set: ReadonlySet<string>, key: string, present: boolean): ReadonlySet<string> {
  const next = new Set(set);
  if (present) {
    next.add(key);
  } else {
    next.delete(key);
  }
  return next;
}

/**
 * The CSV column a row should map onto, resolved from the field the server actually created
 * rather than from the type that was asked for.
 *
 * Null for a composite, which spans several columns and so has no single answer. A list's
 * options share one column. Which of them
 * this column holds is asked in the field picker afterwards, not here: it is the same question
 * as any other mapping, and the picker already knows how to ask it.
 */
function columnFor(field: MemberCustomField): string | null {
  return matchShape(field.type, {
    scalar: () => memberCustomFieldCsvColumns([field])[0]?.value ?? null,
    record: () => null,
    set: () => memberCustomFieldCsvColumns([field])[0]?.value ?? null,
  });
}

export function MappingStep({
  status,
  isSubmitting,
  beginSubmission,
  endSubmission,
  isConfirming,
  onConfirmingChange,
  fileData,
  mapping,
  mappingError,
  showMappingErrors,
  dataPreviewIndex,
  targetGroups,
  canCreateCustomFields,
  labelPicker,
  onUpdateMapping,
  onFieldCreated,
  onDataPreviewIndexChange,
  onStartOver,
  onColumnsChanged,
  onUpload,
}: MappingStepProps) {
  const admin7Design = useFeatureFlag('admin7Design');

  // Columns switched on without a target yet, and columns switched off that still have one.
  // Between them and the mapping, a column is either in the import or out of it — and what it
  // was mapped to survives being switched off, because that is a different decision.
  const [pendingColumns, setPendingColumns] = useState<ReadonlySet<string>>(new Set());
  const [excludedColumns, setExcludedColumns] = useState<ReadonlySet<string>>(new Set());
  // Raised when Import is pressed on a table that cannot be imported, and cleared by any
  // answer to it. Set afresh on every press, so pressing Import again scrolls back to the
  // first offender below rather than sitting inert.
  const [incomplete, setIncomplete] = useState<IncompleteImport | null>(null);

  // Each row's field picker, so a refusal can bring the column it names into view. A long
  // file scrolls, and naming a column the publisher would have to go looking for is barely
  // better than not naming it.
  const fieldTriggers = useRef(new Map<string, HTMLElement>());

  // After the refusal has rendered rather than while handling the click: the message appears
  // below the table and takes its height from it, so scrolling first would aim at a table
  // that is about to get shorter and leave the row half under the new bottom edge. Layout,
  // not effect, so it lands before the frame the message arrives in is painted.
  useLayoutEffect(() => {
    const [firstUndecided] = incomplete?.columns ?? [];
    if (!firstUndecided) {
      return;
    }
    // 'nearest' scrolls only as far as it has to, leaving a column already in view where
    // it was; scroll-my on the trigger keeps it off the edge it arrives at.
    fieldTriggers.current.get(firstUndecided)?.scrollIntoView({
      block: 'nearest',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [incomplete]);

  // The create popover: the column a field is being made for, and whether it is open. Kept once
  // it closes, so it fades out showing that column's form, and each opening is a new session that
  // starts its form afresh. Held here rather than by the modal, which only ever forwarded it, so
  // it clears with the table on Start over instead of outliving the file it belonged to.
  const [creating, setCreating] = useState<{
    column: string;
    session: number;
    open: boolean;
  } | null>(null);
  const createFieldForColumn = creating?.open ? creating.column : null;
  const closeCreateForm = () => setCreating((current) => current && { ...current, open: false });
  const creatableTypes = useCreatableMemberCustomFieldTypes();
  // What the popover hangs from: the column's field button, looked up whenever the popover asks,
  // so a button drawn afresh is the one it finds.
  const createColumn = creating?.column;
  const createAnchor = useMemo(
    () => ({
      get current() {
        return createColumn === undefined
          ? null
          : (fieldTriggers.current.get(createColumn) ?? null);
      },
    }),
    [createColumn],
  );

  // Which row's field picker is open, and what it is filtered by. Held here rather than in
  // each picker because creating a composite has to reopen the picker it was launched from,
  // filtered to the field just made — and only one can be open at a time regardless.
  const [openPicker, setOpenPicker] = useState<{ columnKey: string; search: string } | null>(null);

  // The create's outcome is this step's business: a scalar finishes a row's mapping, a composite
  // reopens the picker, and a refusal has to keep the form on screen to be shown in. The form
  // asks; this answers.
  const {
    attempt: createAttempt,
    create,
    reset: resetCreate,
  } = useCustomFieldCreateAttempt({
    // The row is then mapped by hand from the list.
    createdUnusable:
      'The field was created, but this column could not be mapped to it. Choose it from the list.',
  });
  const isCreating = createAttempt.state === 'saving';

  // The whole create, from asking to what its answer means for the row. Named rather than
  // inlined into the form's prop: it is the step's business end, not markup.
  const createFieldForRow = async (rowKey: string, values: CustomFieldValues) => {
    const field = await create(values);
    if (!field) {
      return;
    }

    const column = columnFor(field);
    onFieldCreated(rowKey, column);
    closeCreateForm();
    // Creating a field for a column the import was refused over is an answer to that
    // refusal, so it clears with the others. A composite is not answered yet — its part is
    // still to choose — but the message named a column, not a part, and leaving it up would
    // keep pointing at a row that has moved on.
    setIncomplete(null);

    if (column) {
      // A scalar is fully mapped now, so the popover just closes, and hands focus back to the
      // row's field button.
      return;
    }
    // A composite spans several columns, so which of them this one holds is still open.
    // Asked in the picker, filtered to the new field: the same question as any other
    // mapping, rather than a third control on the form for the one type that needs it.
    showPicker(rowKey, field.name);
  };

  // Locked while checking automations or uploading. A create keeps its modal popover open, so the rows
  // can't be reached then anyway; the check stays as a guard.
  const isBusy = status === 'UPLOADING' || isSubmitting;
  const isRowLocked = (_row: MappingPreviewRow) => isBusy || isCreating;

  // Opening a row's picker drops whatever the last create left behind. The create popover is
  // modal, so this only runs once it has closed, as when a composite reopens its row's picker to
  // choose the part the new field holds.
  const showPicker = (columnKey: string, search: string) => {
    // A refusal belonged to the form that was open. Left standing it would greet the next one,
    // under an input nobody has touched, and a ceiling refusal would arrive with its Save
    // already disabled.
    resetCreate();
    closeCreateForm();
    setOpenPicker({ columnKey, search });
  };

  const showCreateForm = (columnKey: string) => {
    resetCreate();
    setCreating((current) => ({
      column: columnKey,
      session: (current?.session ?? 0) + 1,
      open: true,
    }));
  };

  // A target belongs to one column, so mapping it here takes it from whichever column held
  // it. That column keeps its place in the import with the field still to answer: it did not
  // ask to lose anything, and should not silently drop out of the import with nothing said.
  const claimTarget = (row: MappingPreviewRow, target: string) => {
    const previousHolder = mapping?.getKeyByValue(target);
    if (previousHolder && previousHolder !== row.key) {
      setPendingColumns((previous) => toggled(previous, previousHolder, true));
    }
    onUpdateMapping(row.key, target);
  };

  const isImported = useCallback(
    (row: Pick<MappingPreviewRow, 'key' | 'mapTo'>) =>
      !excludedColumns.has(row.key) && (Boolean(row.mapTo) || pendingColumns.has(row.key)),
    [excludedColumns, pendingColumns],
  );

  // Switching a column off leaves its field alone: excluding a column from this import and
  // choosing what it holds are different answers, and switching it back on should not make
  // the publisher pick again.
  const setImported = (row: MappingPreviewRow, imported: boolean) => {
    setIncomplete(null);
    onColumnsChanged();
    setExcludedColumns((previous) => toggled(previous, row.key, !imported));
    setPendingColumns((previous) => toggled(previous, row.key, imported && !row.mapTo));
    if (!imported && createFieldForColumn === row.key) {
      closeCreateForm();
    }
  };

  // Both refusals read the same way, and the mapping error wins: a file with no email column
  // cannot be imported at all, whereas an undecided column is one answer away.
  // Gated as the shipped step gates it, deliberately. The gate is dead — it only opens when
  // Import is pressed, and that button is disabled in the one state that sets a mapping error
  // — but opening it changes nothing a publisher can reach: papaparse does not throw, so the
  // parse and read messages behind it cannot fire, and the empty-file case the table already
  // reports in its own body. Left matching the shipped import until csv.ts stops discarding
  // papaparse's errors, which is what would make any of these reachable. See BER ticket.
  const visibleError = (showMappingErrors && mappingError) || incomplete?.message;
  // A refusal that names columns is marked on their own selects, so the table is left alone:
  // reddening the whole of it would point at every row for the sake of one. Every other
  // refusal is about the file rather than a row anyone can be sent to, so the table carries it.
  const tableError = Boolean(visibleError) && !incomplete?.columns.size;

  const columnCount = 4;

  // Every column the file has, not the ones the previewed row happens to carry. Papaparse
  // omits keys for a row with fewer cells than the header, so reading columns off a single row
  // lets a ragged CSV hide one from the table entirely — and a column the mapping never names
  // is carried through by the importer rather than left out, which is the opposite of what a
  // publisher who never saw it would expect. The preview index chooses which values are shown;
  // it must never decide which columns exist.
  // Derived rather than passed: all three are facts about the file and where the preview
  // sits in it, both of which are already here. Sent down as well, they could only ever
  // differ from their source by a bug.
  const membersCount = fileData.length;
  const hasPrevRecord = dataPreviewIndex > 0;
  const hasNextRecord = Boolean(fileData[dataPreviewIndex + 1]);

  const columnKeys = useMemo(() => columnsOf(fileData), [fileData]);
  // What the column a field is being created for says about a list made from it, read once as the
  // create form opens: from every row, since the whole file is already in memory, so the list
  // holds every answer the import will meet.
  const suggestList = useCallback(
    () =>
      listSuggestionFor(
        createFieldForColumn === null
          ? []
          : fileData.map((record) => record[createFieldForColumn] ?? ''),
      ),
    [fileData, createFieldForColumn],
  );

  const currentlyDisplayedData: MappingPreviewRow[] = mapping
    ? columnKeys.map((key) => ({
        key,
        value: fileData[dataPreviewIndex]?.[key] ?? '',
        mapTo: mapping.get(key),
      }))
    : [];

  // Every column gets an entry, including the ones this import skips. The importer treats a
  // column the mapping does not mention as "pass it through under its own header" — which
  // for a custom-field column means importing it. Skipping a column therefore means naming
  // it with an empty target, never leaving it out.
  const importMapping = useMemo<Record<string, string | null>>(
    () =>
      Object.fromEntries(
        columnKeys.map((key) => {
          const mapTo = mapping?.get(key) ?? null;
          const included = isImported({ key, mapTo });
          return [key, included ? mapTo : ''];
        }),
      ),
    [columnKeys, mapping, isImported],
  );

  // What refuses this import, read off the mapping actually being sent. With custom fields
  // on it is answered here, because this is the only place that knows both the mapping and
  // which columns are in the import. A file-level problem (empty, unreadable) is the modal's
  // to report and it refuses the upload itself, so nothing about the mapping is worth saying
  // ahead of it.
  //
  // Off, both checks belong to the modal exactly as they always did.
  const importRefusal = (): IncompleteImport | null => {
    if (mappingError) {
      return null;
    }

    if (!Object.values(importMapping).includes('email')) {
      return {
        message:
          'Please map "Email" to one of the fields in the CSV, and make sure it is selected.',
        columns: new Set(),
      };
    }

    // Null is a column in the import with nothing chosen for it, which is the one state
    // the table can hold that cannot be sent.
    const undecided = Object.keys(importMapping).filter((column) => importMapping[column] === null);
    if (undecided.length === 0) {
      return null;
    }

    return {
      message: `Choose a field for ${undecided.map((column) => `"${column}"`).join(', ')}, or deselect ${undecided.length === 1 ? 'it' : 'them'}.`,
      columns: new Set(undecided),
    };
  };

  const csvLabelNames = useMemo(
    () => csvAutomationLabelNames({ fileData, mapping: importMapping }),
    [fileData, importMapping],
  );
  const lookup = useLabelNameAutomations({
    labels: labelPicker.resolvedSelectedLabels,
    labelNames: csvLabelNames,
    enabled: membersCount > 0,
  });
  const mounted = useRef(true);
  const handleError = useHandleError();
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const refusal = importRefusal();
  const unresolvedLabels =
    labelPicker.resolvedSelectedLabels.length !== labelPicker.selectedSlugs.length;
  let affectedRows = 0;
  if (isConfirming) {
    affectedRows = countImportAutomationRows({
      fileData,
      mapping: importMapping,
      selectedLabelIds: labelPicker.resolvedSelectedLabels.map(({ id }) => id),
      matchingLabels: lookup.matches.map(({ label }) => label),
    });
  }
  const submitImport = async () => {
    try {
      const matches = await lookup.check();
      if (!mounted.current) {
        return;
      }
      if (matches.length && !isConfirming) {
        onConfirmingChange(true);
        return;
      }
      await onUpload(importMapping);
    } finally {
      endSubmission();
    }
  };

  const handleImport = () => {
    if (isBusy) {
      return;
    }
    if (refusal) {
      setIncomplete(refusal);
      return;
    }
    if (mappingError || unresolvedLabels || !beginSubmission()) {
      return;
    }
    submitImport().catch((error: unknown) => {
      if (mounted.current) {
        handleError(error, {
          displayedMessage: 'An unexpected error occurred, please try again.',
        });
      }
    });
  };

  let importButtonContent: ReactNode = 'Import members';
  if (membersCount > 0) {
    importButtonContent = `Import ${formatNumber(membersCount)} ${membersCount === 1 ? 'member' : 'members'}`;
  }

  return (
    <>
      {/* A flex column inside the height-bounded dialog: the table box below grows into
                whatever room is left, so a short file keeps a small modal and a long one
                fills the viewport rather than scrolling inside a fixed 400px. */}
      {isConfirming && (
        <DialogDescription asChild>
          <Stack className="mt-5 text-base text-foreground" gap="lg">
            <ImportLabelAutomationSummary
              large={affectedRows >= LARGE_LABEL_AUTOMATION_BATCH_SIZE}
              matches={lookup.matches}
            />
          </Stack>
        </DialogDescription>
      )}
      <div className={cn('mt-5 flex min-h-0 flex-1 flex-col space-y-5', isConfirming && 'hidden')}>
        {
          <>
            <div
              className={cn(
                'flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border',
                tableError && 'border-destructive',
              )}
            >
              <div className="min-h-0 flex-1 overflow-auto">
                <Table
                  className={cn(
                    'table-fixed',
                    !admin7Design &&
                      '[&_tr>td:first-child]:pl-4 [&_tr>td:last-child]:pr-2.5 [&_tr>th:first-child]:pl-2 [&_tr>th:last-child]:pr-2',
                  )}
                >
                  <TableHeader>
                    <TableRow className={rowSurfaceClasses.inset}>
                      <TableHead className="w-9">
                        <span className="sr-only">Import this column</span>
                      </TableHead>
                      <TableHead className="w-[26%]">Field</TableHead>
                      <TableHead className="w-[30%]">
                        <div className="flex items-center justify-between">
                          <span>
                            Sample data{' '}
                            <span className="text-muted-foreground">
                              (#{formatNumber(dataPreviewIndex + 1)})
                            </span>
                          </span>
                          <div className="flex items-center">
                            <button
                              aria-label="Show previous sample row"
                              className={cn(
                                'rounded p-0.5 hover:bg-muted',
                                !hasPrevRecord && 'cursor-default opacity-30',
                              )}
                              disabled={!hasPrevRecord || status === 'UPLOADING'}
                              type="button"
                              onClick={() => onDataPreviewIndexChange(dataPreviewIndex - 1)}
                            >
                              <LucideIcon.ChevronLeft className="size-4" />
                            </button>
                            <button
                              aria-label="Show next sample row"
                              className={cn(
                                'rounded p-0.5 hover:bg-muted',
                                !hasNextRecord && 'cursor-default opacity-30',
                              )}
                              disabled={!hasNextRecord || status === 'UPLOADING'}
                              type="button"
                              onClick={() => onDataPreviewIndexChange(dataPreviewIndex + 1)}
                            >
                              <LucideIcon.ChevronRight className="size-4" />
                            </button>
                          </div>
                        </div>
                      </TableHead>
                      <TableHead>Import as</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {currentlyDisplayedData.length > 0 ? (
                      currentlyDisplayedData.map((row) => (
                        /* A row that is out of the import is tinted rather than
                                                    faded. Alpha on the token, not opacity on the row: at
                                                    full strength it read as heavier than the rows that
                                                    matter, and fading the row instead took the field
                                                    control's border down with it.

                                                    No row hover: Shade paints it onto each cell through
                                                    group-hover, so it is turned off there. Nothing here
                                                    responds to a row being pointed at — the controls in
                                                    it have their own hover — and the hover token is
                                                    lighter than the tint above, so on a row out of the
                                                    import it read as the row coming back to life. */
                        <TableRow
                          key={row.key}
                          className={cn(
                            rowSurfaceClasses.inset,
                            '[&>td]:group-hover:bg-transparent',
                            !isImported(row) && 'bg-muted/50',
                          )}
                        >
                          <TableCell>
                            <Checkbox
                              aria-label={`Import ${row.key}`}
                              checked={isImported(row)}
                              disabled={isRowLocked(row)}
                              onCheckedChange={(checked) => setImported(row, checked === true)}
                            />
                          </TableCell>
                          <TableCell
                            className={cn(
                              'text-sm font-medium break-all',
                              !isImported(row) && 'text-muted-foreground',
                            )}
                          >
                            {row.key}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'text-sm break-all',
                              (!row.value || !isImported(row)) && 'text-muted-foreground',
                            )}
                          >
                            {row.value || '\u00A0'}
                          </TableCell>
                          <TableCell>
                            {/* Hidden rather than unmounted for a column out of the
                                                        import: the control it would offer cannot be used, and a
                                                        disabled one has to be styled, faded and explained.
                                                        visibility keeps its box, so the row does not change
                                                        height as columns go in and out, and takes it out of the
                                                        tab order and out of reach of the pointer without a
                                                        second mechanism. The mapping is not lost either way —
                                                        it comes back with the row when it is selected again. */}
                            <FieldPicker
                              canCreateField={canCreateCustomFields}
                              className={cn(!isImported(row) && 'invisible')}
                              columnKey={row.key}
                              disabled={isRowLocked(row)}
                              invalid={incomplete?.columns.has(row.key)}
                              open={openPicker?.columnKey === row.key}
                              search={openPicker?.columnKey === row.key ? openPicker.search : ''}
                              targetGroups={targetGroups}
                              triggerRef={(node) => {
                                if (node) {
                                  fieldTriggers.current.set(row.key, node);
                                } else {
                                  fieldTriggers.current.delete(row.key);
                                }
                              }}
                              value={row.mapTo}
                              onCreateField={() => showCreateForm(row.key)}
                              onOpenChange={(next) =>
                                next ? showPicker(row.key, '') : setOpenPicker(null)
                              }
                              onSearchChange={(search) =>
                                setOpenPicker({ columnKey: row.key, search })
                              }
                              onSelect={(target) => {
                                setIncomplete(null);
                                claimTarget(row, target);
                              }}
                            />
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow className={rowSurfaceClasses.inset}>
                        <TableCell className="text-muted-foreground" colSpan={columnCount}>
                          No data found in the uploaded CSV.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                <CreateCustomFieldPopover
                  key={creating?.session ?? 0}
                  anchorRef={createAnchor}
                  attempt={createAttempt}
                  initialName={creating ? suggestedFieldName(creating.column) : ''}
                  open={createFieldForColumn !== null}
                  suggestList={suggestList}
                  testId="import-create-custom-field"
                  types={creatableTypes}
                  // Focus goes back to the column's field button as the popover closes.
                  onCancel={() => {
                    resetCreate();
                    closeCreateForm();
                  }}
                  onEdit={resetCreate}
                  onSubmit={(values) => {
                    // Against null, as the popover's open is: a blank header is the column ''.
                    if (createFieldForColumn !== null) {
                      void createFieldForRow(createFieldForColumn, values);
                    }
                  }}
                />
              </div>
            </div>

            {visibleError && (
              <p className="text-sm text-destructive" role="alert">
                {visibleError}
              </p>
            )}

            {membersCount > 0 && (
              <p className="text-sm text-muted-foreground">
                If an email address in your CSV matches an existing member, they will be updated
                with the mapped values.
              </p>
            )}

            <div
              className={cn('mt-5', isBusy && 'pointer-events-none opacity-60')}
              {...(isBusy ? { inert: '' } : {})}
            >
              <label className="mb-1 block text-sm font-semibold">Label these members</label>
              <LabelPicker
                isCreating={labelPicker.isCreating}
                labels={labelPicker.labels}
                optionSource={labelPicker.optionSource}
                resolvedSelectedLabels={labelPicker.resolvedSelectedLabels}
                selectedSlugs={labelPicker.selectedSlugs}
                onCreate={labelPicker.createLabel}
                onDelete={labelPicker.deleteLabel}
                onEdit={labelPicker.editLabel}
                onToggle={labelPicker.toggleLabel}
              />
            </div>
          </>
        }
      </div>

      <DialogFooter className="mt-5">
        <Button
          disabled={isBusy}
          variant="outline"
          onClick={isConfirming ? () => onConfirmingChange(false) : onStartOver}
        >
          {isConfirming ? 'Back' : 'Start over'}
        </Button>
        <Button
          disabled={isBusy || membersCount === 0 || (!refusal && unresolvedLabels)}
          loading={isBusy || (!refusal && lookup.isLoading)}
          onClick={handleImport}
        >
          {importButtonContent}
        </Button>
      </DialogFooter>
    </>
  );
}
