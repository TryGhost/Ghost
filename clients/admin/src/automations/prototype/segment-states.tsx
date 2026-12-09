// PROTOTYPE ONLY (NY-1836): every segment trigger state on one page, each with where it lives and
// the real UI for it, so they can be reviewed together. Reached at /automations/segment-states.
// The segments and members are made up, and nothing saves. Don't merge this page.
import React, { useState } from 'react';
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Separator,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@tryghost/shade/components';
import { Box, Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { Link, useParams } from '@tryghost/admin-x-framework';
import type { AutomationRunHistory } from '@tryghost/admin-x-framework/api/automation-run-history';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { toast } from 'sonner';
import { segmentStatesKit as kit } from '@/members/api';
import { SegmentPublishDescription } from '@/automations/components/automation-status-dialog';
import {
  AutomationCard,
  AutomationCardHeader,
} from '@/automations/components/canvas/automation-card';
import { HistoryCard } from '@/automations/components/canvas/history-card';
import PickerOption from '@/automations/components/canvas/picker-option';
import { SegmentTriggerPicker } from '@/automations/components/canvas/segment-trigger-picker';
import { mapRunHistory } from '@/automations/utils/run-history';

type StatesApiOptions = React.ComponentProps<typeof kit.StatesData>['options'];

const [NEW_MEMBERS, , ENGAGED_FREE, , ANNUAL] = kit.ALL_SEGMENT_SUGGESTIONS;

const notRun = (what: string) => toast(`Prototype: ${what}`);

// --- Page structure, as on the lead magnet states page ---

const State: React.FC<
  React.PropsWithChildren<{
    title: string;
    // Where in Admin this lives, under the title.
    location: string;
    useCase?: React.ReactNode;
    openQuestion?: React.ReactNode;
  }>
> = ({ title, location, useCase, openQuestion, children }) => (
  <Stack className="gap-10" gap="none">
    <Stack className="max-w-2xl" gap="xs">
      <Text as="h2" size="2xl" weight="semibold">
        {title}
      </Text>
      <Text size="sm" tone="secondary">
        {location}
      </Text>
      {useCase && (
        <Text size="md" tone="secondary">
          {useCase}
        </Text>
      )}
      {openQuestion && (
        <Text size="md" tone="secondary">
          <strong>Open question:</strong> {openQuestion}
        </Text>
      )}
    </Stack>
    <Separator />
    <Stack className="gap-16" gap="none">
      {children}
    </Stack>
  </Stack>
);

// An example's name and what it covers above it.
const Column: React.FC<React.PropsWithChildren<{ name: string; description?: string }>> = ({
  name,
  description,
  children,
}) => (
  <Stack gap="lg">
    <Stack className="max-w-2xl" gap="xs">
      <Text size="md" weight="medium">
        {name}
      </Text>
      {description && (
        <Text size="sm" tone="secondary">
          {description}
        </Text>
      )}
    </Stack>
    {children}
  </Stack>
);

interface Case {
  name: string;
  hint?: string;
}

// Tabs that switch an example between its cases, remounting it so each starts fresh.
function CaseSwitcher<C extends Case>({
  cases,
  children,
}: {
  cases: readonly C[];
  children: (current: C) => React.ReactNode;
}) {
  const [currentName, setCurrentName] = useState(cases[0].name);
  const current = cases.find(({ name }) => name === currentName) ?? cases[0];
  return (
    <Stack gap="lg">
      <Tabs value={current.name} variant="button-sm" onValueChange={setCurrentName}>
        <TabsList className="flex-wrap">
          {cases.map(({ name }) => (
            <TabsTrigger
              key={name}
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:hover:bg-primary data-[state=active]:hover:text-primary-foreground"
              value={name}
            >
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Stack key={current.name} className="gap-10" gap="none">
        {children(current)}
        {current.hint && (
          <Text className="italic" size="sm" tone="secondary">
            {current.hint}
          </Text>
        )}
      </Stack>
    </Stack>
  );
}

// An alert dialog laid out in place: the dialog's context without its overlay.
const InlineAlertDialog: React.FC<React.PropsWithChildren<{ label: string }>> = ({
  label,
  children,
}) => (
  <AlertDialog open onOpenChange={() => {}}>
    <div
      aria-label={label}
      className="grid w-[512px] gap-6 rounded-lg bg-surface-elevated-2 p-6 shadow-lg"
      role="group"
    >
      {children}
    </div>
  </AlertDialog>
);

// The trigger card's shell (`TriggerCard`).
const TriggerShell: React.FC<React.PropsWithChildren> = ({ children }) => (
  <AutomationCard aria-label="Member entered segment" className="w-[400px]" gap="xl">
    <AutomationCardHeader
      icon={<LucideIcon.ChartPie className="size-4" />}
      iconClassName="p-2.5 text-foreground"
      title="Member entered segment"
    />
    {children}
  </AutomationCard>
);

// --- Trigger ---

const SegmentTriggerExample: React.FC<{
  segmentId?: string;
  locked?: boolean;
  deleted?: boolean;
  error?: string;
  hint?: string;
}> = ({ segmentId: initialId, locked = false, deleted: initiallyDeleted = false, error, hint }) => {
  const [segmentId, setSegmentId] = useState(initialId);
  const [deleted, setDeleted] = useState(initiallyDeleted);
  const [errorMessage, setErrorMessage] = useState(error);
  return (
    <TriggerShell>
      <SegmentTriggerPicker
        deleted={deleted}
        disabled={locked}
        errorMessage={errorMessage}
        hint={hint}
        segmentId={segmentId}
        onChange={(next) => {
          setSegmentId(next);
          setDeleted(false);
          setErrorMessage(undefined);
        }}
      />
    </TriggerShell>
  );
};

// The new automation screen's trigger options (new-automation.tsx), every one switched on.
const TRIGGER_OPTIONS = [
  [LucideIcon.UserPlus, 'Free member signed up', 'When someone signs up as a free member'],
  [
    LucideIcon.CreditCard,
    'Paid subscription started',
    'When a new or free member starts a paid subscription',
  ],
  [
    LucideIcon.ArrowRightLeft,
    'Paid subscription changed',
    "When a member's paid subscription moves to another tier or ends",
  ],
  [LucideIcon.Tag, 'Label added', 'When a label is added to a member'],
  [LucideIcon.ChartPie, 'Member entered segment', 'When a member starts matching a segment'],
] as const;

const TRIGGER_CASES: (Case & { render: () => React.ReactNode })[] = [
  {
    name: 'Picker',
    render: () => (
      <Stack
        className="w-[400px] rounded-xl border border-border-default bg-surface-elevated p-2 shadow-sm"
        gap="none"
      >
        <Text className="px-4 pt-4 pb-2" weight="semibold">
          Select a trigger
        </Text>
        {TRIGGER_OPTIONS.map(([Icon, title, description]) => (
          <PickerOption
            key={title}
            description={description}
            icon={Icon}
            label={title}
            onClick={() => notRun(`starts a "${title}" automation`)}
          />
        ))}
      </Stack>
    ),
  },
  {
    name: 'Set up',
    hint: 'Open the dropdown to pick a segment or make a new one',
    render: () => <SegmentTriggerExample />,
  },
  { name: 'Locked', render: () => <SegmentTriggerExample segmentId={kit.VIPS.id} locked /> },
  {
    name: 'Refresh hint',
    hint: 'Evan’s spike says when members are added. Do we say it, and where?',
    render: () => (
      <SegmentTriggerExample
        hint="Segment membership is checked every 24 hours."
        segmentId={kit.VIPS.id}
      />
    ),
  },
  {
    name: 'Errors',
    hint: 'Pick a segment to clear an error',
    render: () => (
      <Inline align="start" className="flex-wrap gap-x-10 gap-y-8">
        <Column description="Publishing or saving without one picked." name="Segment missing">
          <SegmentTriggerExample error="Select a segment" />
        </Column>
        <Column
          description="The segment was deleted after the automation was set up."
          name="Segment deleted"
        >
          <SegmentTriggerExample error="Select a different segment" deleted />
        </Column>
      </Inline>
    ),
  },
];

const TriggerState: React.FC = () => (
  <State location="Automation editor" title="Trigger">
    <CaseSwitcher cases={TRIGGER_CASES}>
      {({ render }) => <kit.StatesData>{render()}</kit.StatesData>}
    </CaseSwitcher>
  </State>
);

// --- Segment dropdown ---

const DropdownExample: React.FC<{ segments: Segment[]; isLoading?: boolean; failed?: boolean }> = ({
  segments,
  isLoading = false,
  failed = false,
}) => {
  const [selectedId, setSelectedId] = useState<string>();
  return (
    // The dropdown's surface, open in place, as wide as the trigger card's dropdown.
    <div className="w-[352px] rounded-md border border-border/60 bg-surface-elevated-2 p-1 shadow-md">
      <kit.SegmentList
        isLoading={isLoading}
        segments={segments}
        selectedId={selectedId}
        onNewSegment={() => notRun('the create segment dialog opens')}
        onRetry={failed ? () => notRun('the segments load again') : undefined}
        onSelect={(segment) => setSelectedId(segment.id)}
      />
    </div>
  );
};

const DROPDOWN_CASES: (Case & { render: () => React.ReactNode })[] = [
  { name: 'No segments', render: () => <DropdownExample segments={[]} /> },
  { name: 'A few', render: () => <DropdownExample segments={kit.FEW_SEGMENTS} /> },
  {
    name: 'Many',
    hint: 'Search appears past 7 segments. Search for something that isn’t there to see no results',
    render: () => <DropdownExample segments={kit.MANY_SEGMENTS} />,
  },
  { name: 'Loading', render: () => <DropdownExample segments={[]} isLoading /> },
  { name: 'Couldn’t load', render: () => <DropdownExample segments={[]} failed /> },
];

const DropdownState: React.FC = () => (
  <State location="Automation editor, Trigger" title="Segment dropdown">
    <CaseSwitcher cases={DROPDOWN_CASES}>
      {({ render }) => <kit.StatesData>{render()}</kit.StatesData>}
    </CaseSwitcher>
  </State>
);

// --- Create segment ---

const BUILDER_CASES: (Case & {
  start?: (typeof kit.ALL_SEGMENT_SUGGESTIONS)[number];
  options?: StatesApiOptions;
  submit?: boolean;
})[] = [
  { name: 'Empty', hint: 'Pick a suggestion or add a filter to bring in the members' },
  { name: 'Loading', start: NEW_MEMBERS, options: { members: 'loading' } },
  {
    name: 'Results',
    start: ENGAGED_FREE,
    hint: 'Columns follow the filters, as on the members list. A member without opens shows N/A',
  },
  { name: 'No match', start: ANNUAL, options: { members: 'empty' } },
  {
    name: 'Couldn’t load',
    start: NEW_MEMBERS,
    options: { members: 'error-once' },
    hint: 'Retry loads them',
  },
  {
    name: 'Name taken',
    start: NEW_MEMBERS,
    options: { create: 'name-taken' },
    submit: true,
    hint: 'Change the name to clear the error',
  },
];

const CreateSegmentState: React.FC = () => (
  <State location="Automation editor, Trigger, + New segment" title="Create segment">
    <CaseSwitcher cases={BUILDER_CASES}>
      {({ start, options, submit }) => (
        <kit.StatesData options={options}>
          <kit.SegmentBuilderInline
            start={start}
            submit={submit}
            suggestions={kit.ALL_SEGMENT_SUGGESTIONS}
          />
        </kit.StatesData>
      )}
    </CaseSwitcher>
  </State>
);

// --- Start automation ---

const PublishExample: React.FC<{ segment?: Segment }> = ({ segment }) => {
  const [includeExisting, setIncludeExisting] = useState(false);
  return (
    <InlineAlertDialog label="Start your automation?">
      <AlertDialogHeader>
        <AlertDialogTitle>Start your automation?</AlertDialogTitle>
        {segment ? (
          <SegmentPublishDescription
            id={segment.id}
            includeExisting={includeExisting}
            onIncludeExistingChange={setIncludeExisting}
          />
        ) : (
          <AlertDialogDescription>
            Once published, your automation goes live. Any member who meets the trigger will be
            enrolled automatically.
          </AlertDialogDescription>
        )}
      </AlertDialogHeader>
      <AlertDialogFooter>
        <Button variant="outline" onClick={() => notRun('the dialog closes')}>
          Cancel
        </Button>
        <Button
          onClick={() =>
            notRun(
              includeExisting
                ? 'publishes, with the members already in the segment'
                : 'publishes, for members who join from now on',
            )
          }
        >
          Publish
        </Button>
      </AlertDialogFooter>
    </InlineAlertDialog>
  );
};

const PUBLISH_CASES: (Case & { render: () => React.ReactNode })[] = [
  {
    name: 'Default',
    hint: 'Today’s copy, for the other triggers',
    render: () => <PublishExample />,
  },
  { name: 'Segment with members', render: () => <PublishExample segment={kit.VIPS} /> },
  {
    name: 'Empty segment',
    hint: 'No one to include, so no checkbox',
    render: () => <PublishExample segment={kit.EMPTY_SEGMENT} />,
  },
];

const StartAutomationState: React.FC = () => (
  <State location="Automation editor, Publish" title="Start automation">
    <CaseSwitcher cases={PUBLISH_CASES}>
      {({ render }) => <kit.StatesData>{render()}</kit.StatesData>}
    </CaseSwitcher>
  </State>
);

// --- Run history ---

const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

const step = (
  id: string,
  status: AutomationRunHistory['steps'][number]['status'],
  action: AutomationRunHistory['steps'][number]['action'],
  started: number,
  finished: number | null,
): AutomationRunHistory['steps'][number] => ({
  id,
  automation_action_revision_id: `revision-${id}`,
  created_at: at(started),
  updated_at: at(finished ?? started),
  ready_at: at(started),
  started_at: at(started),
  finished_at: finished === null ? null : at(finished),
  email_sent_at: action.type === 'send_email' && status === 'finished' ? at(started) : null,
  email_delivered_at: null,
  status,
  action,
});

const WELCOME = {
  id: 'welcome',
  type: 'send_email' as const,
  data: { email_subject: 'Welcome to the VIP list', email_lexical: '' },
};
const WAIT = { id: 'wait', type: 'wait' as const, data: { wait_hours: 72 } };
const PERKS = {
  id: 'perks',
  type: 'send_email' as const,
  data: { email_subject: 'Your VIP perks', email_lexical: '' },
};

const run = (
  status: AutomationRunHistory['status'],
  steps: AutomationRunHistory['steps'],
): AutomationRunHistory => ({
  id: `run-${status}`,
  automation_id: 'automation',
  created_at: at(6),
  status,
  failed: false,
  member: { id: 'member', name: 'Maya Okafor', email: 'maya@example.com' },
  steps,
});

const LEFT_SEGMENT_RUN = run('exited_early', [
  step('1', 'finished', WELCOME, 6, 6),
  step('2', 'member left segment', WAIT, 6, 4),
]);
const COMPLETED_RUN = run('completed', [
  step('1', 'finished', WELCOME, 6, 6),
  step('2', 'finished', WAIT, 6, 3),
  step('3', 'finished', PERKS, 3, 3),
]);

const RunHistoryExample: React.FC<{ history: AutomationRunHistory }> = ({ history }) => (
  <Stack className="w-[400px]" gap="md">
    {mapRunHistory(history, null, 'segment_entered').map((card) => (
      <HistoryCard key={card.id} card={card} />
    ))}
  </Stack>
);

const RUN_CASES: (Case & { history: AutomationRunHistory })[] = [
  {
    name: 'Left segment',
    history: LEFT_SEGMENT_RUN,
    hint: 'Members stop early when they no longer match the segment',
  },
  { name: 'Completed', history: COMPLETED_RUN, hint: 'For comparison' },
];

const RunHistoryState: React.FC = () => (
  <State location="Automation editor, Performance, a member’s run" title="Run history">
    <CaseSwitcher cases={RUN_CASES}>
      {({ history }) => <RunHistoryExample history={history} />}
    </CaseSwitcher>
    {/* The automation sidebar's Settings tab. */}
    <Box className="w-[320px]">
      <Field>
        <FieldLabel>Stop conditions</FieldLabel>
        {/* As getStopConditionDescription in automation-sidebar.tsx writes it. */}
        <FieldDescription>
          Members stop early if they unsubscribe or leave the {kit.VIPS.name} segment.
        </FieldDescription>
      </Field>
    </Box>
  </State>
);

// --- Edit segment ---

// Widening VIPs from 248 to 3,048 members: 2,840 start matching and 40 stop.
const EDIT = { before: 248, after: 3_048, entering: 2_840, leaving: 40 };

const UpdateSegmentExample: React.FC<React.PropsWithChildren> = ({ children }) => (
  <InlineAlertDialog label="Update segment">
    <AlertDialogHeader>
      <AlertDialogTitle>Update “{kit.VIPS.name}”?</AlertDialogTitle>
      <AlertDialogDescription asChild>
        <Stack gap="md">
          <p>
            This changes the segment from <strong>{formatNumber(EDIT.before)}</strong> to{' '}
            <strong>{formatNumber(EDIT.after)}</strong> members.
          </p>
          {children}
        </Stack>
      </AlertDialogDescription>
    </AlertDialogHeader>
    <AlertDialogFooter>
      <Button variant="outline" onClick={() => notRun('the dialog closes')}>
        Cancel
      </Button>
      <Button onClick={() => notRun('the segment is updated')}>Update segment</Button>
    </AlertDialogFooter>
  </InlineAlertDialog>
);

const EditInAutomationExample: React.FC = () => {
  const [automation] = kit.useStandInAutomations(1);
  return (
    <UpdateSegmentExample>
      <p>
        <strong>{kit.VIPS.name}</strong> is the trigger for the active automation{' '}
        <strong>{automation?.name}</strong>. About <strong>{formatNumber(EDIT.entering)}</strong>{' '}
        members who start matching will be enrolled, and{' '}
        <strong>{formatNumber(EDIT.leaving)}</strong> who stop matching will leave it early.
      </p>
    </UpdateSegmentExample>
  );
};

// The first two as update-segment-dialog.tsx writes them, which isn't changed here.
const EDIT_CASES: (Case & { render: () => React.ReactNode })[] = [
  { name: 'Not in use', render: () => <UpdateSegmentExample /> },
  {
    name: 'Used by a scheduled post',
    hint: 'Already on main, for comparison',
    render: () => (
      <UpdateSegmentExample>
        <p>
          It’s used in{' '}
          <kit.UsedIn
            posts={[
              {
                id: 'post',
                title: 'Spring perks for VIPs',
                status: 'scheduled',
                published_at: at(-3),
              },
            ]}
          />
          , which will follow the change.
        </p>
      </UpdateSegmentExample>
    ),
  },
  {
    name: 'In use by an automation',
    hint: 'Made-up numbers. Today we only know the totals before and after',
    render: () => <EditInAutomationExample />,
  },
];

const EditSegmentState: React.FC = () => (
  <State
    location="Members, segment with changed filters, Update segment"
    openQuestion="Does Core treat members who match because the filter changed as entering the segment? If not, this warning isn’t needed. If so, can we count who starts and stops matching, and should there be a choice not to enroll them?"
    title="Edit segment"
  >
    <CaseSwitcher cases={EDIT_CASES}>
      {({ render }) => <kit.StatesData>{render()}</kit.StatesData>}
    </CaseSwitcher>
  </State>
);

// --- Delete segment ---

const InUseExample: React.FC<{ count: number }> = ({ count }) => {
  const automations = kit.useStandInAutomations(count);
  return (
    <InlineAlertDialog label="Can't delete segment">
      <AlertDialogHeader>
        <AlertDialogTitle>Can&apos;t delete segment</AlertDialogTitle>
        <AlertDialogDescription>
          <kit.SegmentTriggersAutomationsText automations={automations} segment={kit.VIPS} />
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <Button variant="outline" onClick={() => notRun('the dialog closes')}>
          Close
        </Button>
        <Button asChild>
          {automations.length === 1 ? (
            <Link to={`/automations/${automations[0]?.id}`}>Go to automation</Link>
          ) : (
            <Link to="/automations">Go to automations</Link>
          )}
        </Button>
      </AlertDialogFooter>
    </InlineAlertDialog>
  );
};

// The other two as delete-segment-dialog.tsx writes them, which isn't changed here.
const DELETE_CASES: (Case & { render: () => React.ReactNode })[] = [
  {
    name: 'Not in use',
    render: () => (
      <InlineAlertDialog label="Delete segment">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{kit.VIPS.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            Deleting this segment removes it for all staff. Your members won’t be changed or
            removed.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => notRun('the dialog closes')}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => notRun('the segment is deleted')}>
            Delete segment
          </Button>
        </AlertDialogFooter>
      </InlineAlertDialog>
    ),
  },
  {
    name: 'Used by a scheduled post',
    hint: 'Already on main, for comparison',
    render: () => (
      <InlineAlertDialog label="Segment in use">
        <AlertDialogHeader>
          <AlertDialogTitle>“{kit.VIPS.name}” is in use</AlertDialogTitle>
          <AlertDialogDescription>
            It can’t be deleted while it’s used in{' '}
            <kit.UsedIn
              posts={[
                {
                  id: 'post',
                  title: 'Spring perks for VIPs',
                  status: 'scheduled',
                  published_at: at(-3),
                },
              ]}
            />
            . Unschedule it or wait until its email is sent.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => notRun('the dialog closes')}>
            Close
          </Button>
        </AlertDialogFooter>
      </InlineAlertDialog>
    ),
  },
  { name: 'In use by 1 automation', render: () => <InUseExample count={1} /> },
  {
    name: 'In use by 3 automations',
    hint: 'Go to automations opens the automations list',
    render: () => <InUseExample count={3} />,
  },
];

const DeleteSegmentState: React.FC = () => (
  <State location="Members, segment page, Delete" title="Delete segment">
    <CaseSwitcher cases={DELETE_CASES}>
      {({ render }) => <kit.StatesData>{render()}</kit.StatesData>}
    </CaseSwitcher>
  </State>
);

// --- Archived ---

const ArchivedPicker: React.FC<{ Picker: typeof kit.SegmentPickerV1 }> = ({ Picker }) => {
  const [segmentId, setSegmentId] = useState<string>();
  return (
    <kit.StatesData>
      <TriggerShell>
        <Picker
          suggestions={kit.ALL_SEGMENT_SUGGESTIONS}
          value={segmentId}
          onChange={setSegmentId}
        />
      </TriggerShell>
    </kit.StatesData>
  );
};

const ArchivedState: React.FC = () => (
  <State
    location="Automation editor, Trigger, + New segment"
    title="Archived"
    useCase="Earlier directions for making a segment, kept for reference. Open the dropdown, then New segment."
  >
    <Column description="The builder opens inside the dropdown." name="V1. Renato’s original">
      <ArchivedPicker Picker={kit.SegmentPickerV1} />
    </Column>
    <Column description="Conditions on the left, members on the right." name="V3. Modal 2 col">
      <ArchivedPicker Picker={kit.SegmentPickerV3} />
    </Column>
  </State>
);

// --- Page ---

const PATTERNS: { slug: string; name: string; Pattern: React.FC }[] = [
  { slug: 'trigger', name: 'Trigger', Pattern: TriggerState },
  { slug: 'dropdown', name: 'Segment dropdown', Pattern: DropdownState },
  { slug: 'create', name: 'Create segment', Pattern: CreateSegmentState },
  { slug: 'start-automation', name: 'Start automation', Pattern: StartAutomationState },
  { slug: 'run-history', name: 'Run history', Pattern: RunHistoryState },
  { slug: 'edit', name: 'Edit segment', Pattern: EditSegmentState },
  { slug: 'delete', name: 'Delete segment', Pattern: DeleteSegmentState },
];
const ARCHIVED = { slug: 'archived', name: 'Archived', Pattern: ArchivedState };

const NavLink: React.FC<{ slug: string; name: string; isCurrent: boolean }> = ({
  slug,
  name,
  isCurrent,
}) => (
  <Link
    aria-current={isCurrent ? 'page' : undefined}
    className={cn(
      'text-sm',
      isCurrent ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground',
    )}
    to={`/automations/segment-states/${slug}`}
  >
    {name}
  </Link>
);

const SegmentStates: React.FC = () => {
  const { pattern: slug } = useParams<{ pattern?: string }>();
  const current = [...PATTERNS, ARCHIVED].find((p) => p.slug === slug) ?? PATTERNS[0];
  const { Pattern } = current;
  return (
    <kit.StatesScope>
      {/* The editor canvas's colour, without its dots. Admin's nav is hidden on this route. */}
      <Inline align="stretch" className="h-full bg-preview-canvas" gap="none">
        <nav
          aria-label="Segment patterns"
          className="flex w-[220px] shrink-0 flex-col gap-6 overflow-y-auto border-r border-border-default p-6"
        >
          <Link
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            to="/automations"
          >
            <LucideIcon.ArrowLeft className="size-4" /> Automations
          </Link>
          <Stack gap="none">
            <Text size="md" weight="semibold">
              Segments
            </Text>
            <Text size="sm" tone="secondary">
              UI states
            </Text>
          </Stack>
          <Stack gap="sm">
            {PATTERNS.map(({ slug: patternSlug, name }) => (
              <NavLink
                key={patternSlug}
                isCurrent={current.slug === patternSlug}
                name={name}
                slug={patternSlug}
              />
            ))}
          </Stack>
          <div className="mt-auto">
            <NavLink
              isCurrent={current.slug === ARCHIVED.slug}
              name={ARCHIVED.name}
              slug={ARCHIVED.slug}
            />
          </div>
        </nav>
        {/* Keyed by pattern, so switching starts the new one at the top. */}
        <Box key={current.slug} className="min-w-0 flex-1 overflow-y-auto p-10">
          <Box className="mx-auto w-full max-w-4xl pb-15">
            <Pattern />
          </Box>
        </Box>
      </Inline>
    </kit.StatesScope>
  );
};

export default SegmentStates;
