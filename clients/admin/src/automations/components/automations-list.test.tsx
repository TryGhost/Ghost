import AutomationsList from './automations-list';
import React from 'react';
import { TooltipProvider } from '@tryghost/shade/components';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const automations = [
  {
    id: 'automation-id-1',
    name: 'Free member welcome flow',
    description: 'Greet new free members.',
    slug: 'member-welcome-email-free',
    status: 'active' as const,
    stats: {
      last_run_created_at: '2026-07-21T07:12:00.000Z',
      total_run_count: 1432,
      in_progress_run_count: 118,
    },
  },
  {
    id: 'automation-id-2',
    name: 'Paid member welcome flow',
    description: 'Welcome new paid members after they start their subscription.',
    slug: 'member-welcome-email-paid',
    status: 'inactive' as const,
    stats: {
      last_run_created_at: null,
      total_run_count: 0,
      in_progress_run_count: 0,
    },
  },
  {
    id: 'automation-id-3',
    name: 'Another automation',
    description: '',
    status: 'inactive' as const,
    stats: {
      last_run_created_at: null,
      total_run_count: 0,
      in_progress_run_count: 0,
    },
  },
];

const renderWithRouter = (ui: React.ReactElement) =>
  render(
    <MemoryRouter>
      <TooltipProvider>{ui}</TooltipProvider>
    </MemoryRouter>,
  );

const AutomationEditorRoute = () => {
  const { id } = useParams();

  return <div>Automation editor: {id}</div>;
};

const renderWithRoutes = () =>
  render(
    <MemoryRouter initialEntries={['/automations']}>
      <Routes>
        <Route
          element={
            <AutomationsList
              automations={automations}
              automationsToShow="non-archived"
              canManage={false}
            />
          }
          path="/automations"
        />
        <Route element={<AutomationEditorRoute />} path="/automations/:id" />
      </Routes>
    </MemoryRouter>,
  );

describe('AutomationsList', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-04T07:12:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [
      'non-archived',
      'No active automations',
      'Every automation you have is archived. Switch views to see them.',
    ],
    [
      'archived',
      'Nothing archived',
      'Archiving an automation takes it off your list without deleting it.',
    ],
    ['all', 'No automations yet', 'Automations you create will show up here.'],
  ] as const)('shows empty copy for %s view', (automationsToShow, title, description) => {
    renderWithRouter(
      <AutomationsList
        automations={
          automationsToShow === 'all'
            ? []
            : [
                {
                  ...automations[0],
                  status: automationsToShow === 'non-archived' ? 'archived' : 'active',
                },
              ]
        }
        automationsToShow={automationsToShow}
        canManage={false}
      />,
    );

    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText(description)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('renders server descriptions and status labels', () => {
    renderWithRouter(
      <AutomationsList
        automations={automations}
        automationsToShow="non-archived"
        canManage={false}
      />,
    );

    expect(screen.getAllByTestId('automation-list-row')).toHaveLength(3);
    expect(screen.getByText('Free member welcome flow')).toBeInTheDocument();
    expect(screen.getByText('Greet new free members.')).toBeInTheDocument();
    expect(screen.getByText('Paid member welcome flow')).toBeInTheDocument();
    expect(
      screen.getByText('Welcome new paid members after they start their subscription.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Another automation')).toBeInTheDocument();
    expect(screen.getAllByText('Live')).toHaveLength(1);
    expect(screen.getAllByText('Off')).toHaveLength(2);
    expect(screen.getByRole('columnheader', { name: 'Last started' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Total runs' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'In progress' })).toBeInTheDocument();
    expect(screen.getByText('1,432')).toBeInTheDocument();
    expect(screen.getByText('118')).toBeInTheDocument();
    expect(screen.getByText('Jul 21')).toHaveAttribute('datetime', '2026-07-21T07:12:00.000Z');
  });

  it('leaves the native menu intact without management access on Admin 7', () => {
    renderWithRouter(
      <AutomationsList
        automations={[automations[0]]}
        automationsToShow="all"
        canManage={false}
        admin7Design
      />,
    );

    expect(fireEvent.contextMenu(screen.getByTestId('automation-list-row'))).toBe(true);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Actions for/ })).not.toBeInTheDocument();
  });

  it('uses the publication calendar for last starts in the Admin 7 list', () => {
    // At 07:12 UTC on August 4 it is just past midnight in Los Angeles.
    const withStart = (date: string) => ({
      ...automations[0],
      id: date,
      stats: { ...automations[0].stats, last_run_created_at: date },
    });
    renderWithRouter(
      <AutomationsList
        automations={[
          withStart('2026-08-04T07:07:00.000Z'),
          withStart('2026-08-04T06:59:00.000Z'),
          automations[0],
          automations[1],
        ]}
        automationsToShow="non-archived"
        canManage={false}
        timezone="America/Los_Angeles"
        admin7Design
      />,
    );

    expect(screen.getByText('5 minutes ago')).toBeInTheDocument();
    expect(screen.getByText('Yesterday')).toHaveAttribute('datetime', '2026-08-04T06:59:00.000Z');
    expect(screen.getByText('21 Jul 2026')).toBeInTheDocument();
    expect(screen.getByText('Never')).toBeInTheDocument();
  });

  it('renders Never when an automation has no last entry', () => {
    renderWithRouter(
      <AutomationsList
        automations={[automations[1]]}
        automationsToShow="non-archived"
        canManage={false}
      />,
    );

    expect(screen.getByText('Never')).toBeInTheDocument();
  });

  it('hides run analytics when stats are unavailable', () => {
    const automationsWithoutStats = automations.map(
      ({ stats: _stats, ...automation }) => automation,
    );

    renderWithRouter(
      <AutomationsList
        automations={automationsWithoutStats}
        automationsToShow="non-archived"
        canManage={false}
      />,
    );

    expect(screen.queryByRole('columnheader', { name: 'Last started' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Total runs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'In progress' })).not.toBeInTheDocument();
    expect(screen.queryByText('1,432')).not.toBeInTheDocument();
  });

  it('links each row to the automation sequence by id', () => {
    renderWithRouter(
      <AutomationsList
        automations={automations}
        automationsToShow="non-archived"
        canManage={false}
      />,
    );

    expect(screen.getByRole('table', { name: 'Automations' })).toBeInTheDocument();
    expect(screen.getAllByRole('rowheader')).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'Free member welcome flow' })).toHaveAttribute(
      'href',
      '/automations/automation-id-1',
    );
    expect(screen.getByRole('link', { name: 'Paid member welcome flow' })).toHaveAttribute(
      'href',
      '/automations/automation-id-2',
    );
  });

  it('follows the row link when clicking another cell', () => {
    renderWithRoutes();

    fireEvent.click(screen.getByText('1,432'));

    expect(screen.getByText('Automation editor: automation-id-1')).toBeInTheDocument();
  });

  it('lets the existing row link handle its own navigation', () => {
    renderWithRoutes();

    fireEvent.click(screen.getByRole('link', { name: 'Free member welcome flow' }));

    expect(screen.getByText('Automation editor: automation-id-1')).toBeInTheDocument();
  });

  it('does not follow the row link when the click is default-prevented', () => {
    renderWithRoutes();
    const analyticsCell = screen.getByText('1,432');
    analyticsCell.addEventListener('click', (event) => event.preventDefault(), { once: true });

    fireEvent.click(analyticsCell);

    expect(screen.queryByText('Automation editor: automation-id-1')).not.toBeInTheDocument();
    expect(analyticsCell).toBeInTheDocument();
  });

  it('renders a table skeleton while loading', () => {
    renderWithRouter(
      <AutomationsList
        automations={[]}
        automationsToShow="non-archived"
        canManage={false}
        isLoading={true}
      />,
    );

    expect(screen.getByTestId('automations-list-loading')).toBeInTheDocument();
    expect(screen.queryByText('No automations yet')).not.toBeInTheDocument();
  });
});
