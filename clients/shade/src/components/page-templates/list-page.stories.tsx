import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '@/components/ui/button';
import { EmptyIndicator } from '@/components/ui/empty-indicator';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { PageMenu, PageMenuItem } from '@/components/ui/pagemenu';
import { ListPage } from '@/components/page-templates/list-page';
import { PageChromeProvider } from '@/components/page-templates/large-page-title';
import { PageHeader } from '@/components/patterns/page-header';
import { ViewBar } from '@/components/patterns/view-bar';
import { FilterBar } from '@/components/patterns/filter-bar';
import { formatNumber } from '@/utils';
import { Filters, type Filter, type FilterFieldConfig } from '@/components/patterns/filters';
import { createFilter } from '@/components/patterns/filters-helpers';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  CalendarDays,
  Circle,
  Filter as FilterIcon,
  Gauge,
  Mail,
  Plus,
  Search,
  Sprout,
  Users,
} from 'lucide-react';

const meta = {
  title: 'Page Templates / List Page',
  component: ListPage,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component: `
ListPage is the canonical recipe for the **List page** type — the recurring structure used by Members, Tags, Comments, Automations, etc.

It is intentionally thin: a vertical flex-col stack with horizontal padding that grows to fill its flex parent. Drop the named slots in as direct children.

- \`<ListPage.Header>\` — sticky, blurred, full-bleed chrome band. Place \`PageHeader\`, \`ViewBar\`, and/or \`FilterBar\` directly inside as siblings. \`FilterBar\` hides itself only when it has no children, so mount it while filters are active.
- \`<ListPage.Body>\` — grows to fill remaining space. Use \`flex-1 flex items-center justify-center\` on the immediate child to vertically center empty/loading states.

With large titles on (\`PageChromeProvider value={{ largeTitles: true }}\`, which Admin sets inside its desktop frame), the title and count scale with the page gutter. They stay compact at minimum padding or after 12px of scrolling. A single solid header keeps the same height throughout. A separator sits under the header's first row unless a \`FilterBar\` takes its place. Pages without a \`PageHeader.Title\` keep the usual header.

\`\`\`tsx
<ListPage>
  <ListPage.Header>
    <PageHeader sticky={false} blurredBackground={false}>…</PageHeader>
    <ViewBar>…</ViewBar>          {/* optional */}
    {hasFilters && <FilterBar>…</FilterBar>}  {/* only while filters are active */}
  </ListPage.Header>
  <ListPage.Body>…</ListPage.Body>
</ListPage>
\`\`\`
                `,
      },
    },
  },
} satisfies Meta<typeof ListPage>;

export default meta;
type Story = StoryObj<typeof ListPage>;

const SAMPLE_MEMBERS = [
  { id: 1, name: 'Ada Lovelace', email: 'ada@example.com', tier: 'Gold' },
  { id: 2, name: 'Grace Hopper', email: 'grace@example.com', tier: 'Silver' },
  { id: 3, name: 'Linus Torvalds', email: 'linus@example.com', tier: 'Free' },
  { id: 4, name: 'Margaret Hamilton', email: 'margaret@example.com', tier: 'Gold' },
];

const memberStatusFields: FilterFieldConfig[] = [
  {
    key: 'memberStatus',
    label: 'Member status',
    type: 'select',
    icon: <Circle className="size-4" />,
    options: [
      { value: 'free', label: 'Free' },
      { value: 'paid', label: 'Paid' },
      { value: 'complimentary', label: 'Complimentary' },
    ],
  },
];

export const WithData: Story = {
  name: 'With data',
  parameters: {
    docs: {
      description: {
        story:
          'A populated list on the page canvas, with a header that blends into it in both themes.',
      },
    },
  },
  render: () => {
    const [search, setSearch] = useState('');
    return (
      <ListPage className="bg-background">
        <ListPage.Header>
          <PageHeader blurredBackground={false} sticky={false}>
            <PageHeader.Left>
              <PageHeader.Title>
                Members
                <PageHeader.Count>{formatNumber(SAMPLE_MEMBERS.length)}</PageHeader.Count>
              </PageHeader.Title>
            </PageHeader.Left>
            <PageHeader.Actions>
              <PageHeader.ActionGroup>
                <InputGroup className="h-[34px] w-[240px]">
                  <InputGroupAddon>
                    <Search className="size-4" strokeWidth={1.75} />
                  </InputGroupAddon>
                  <InputGroupInput
                    className="!h-[34px]"
                    placeholder="Search members..."
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </InputGroup>
                <PageHeader.Action label="Filter">
                  <FilterIcon />
                  Filter
                </PageHeader.Action>
                <PageHeader.Action label="Import">Import</PageHeader.Action>
                <PageHeader.ActionGroup.Primary>
                  <PageHeader.Action label="Add member">
                    <Plus />
                    Add member
                  </PageHeader.Action>
                </PageHeader.ActionGroup.Primary>
              </PageHeader.ActionGroup>
            </PageHeader.Actions>
          </PageHeader>
        </ListPage.Header>
        <ListPage.Body>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Tier</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {SAMPLE_MEMBERS.map((member) => (
                <TableRow key={member.id}>
                  <TableCell>{member.name}</TableCell>
                  <TableCell>{member.email}</TableCell>
                  <TableCell>{member.tier}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListPage.Body>
      </ListPage>
    );
  },
};

export const EmptyState: Story = {
  name: 'Empty state',
  render: () => (
    <ListPage>
      <ListPage.Header>
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <PageHeader.Title>Members</PageHeader.Title>
          </PageHeader.Left>
          <PageHeader.Actions>
            <PageHeader.ActionGroup>
              <PageHeader.ActionGroup.Primary>
                <PageHeader.Action label="Add member">
                  <Plus />
                  Add member
                </PageHeader.Action>
              </PageHeader.ActionGroup.Primary>
            </PageHeader.ActionGroup>
          </PageHeader.Actions>
        </PageHeader>
      </ListPage.Header>
      <ListPage.Body>
        <div className="flex flex-1 items-center justify-center">
          <EmptyIndicator title="No members yet">
            <Users />
          </EmptyIndicator>
        </div>
      </ListPage.Body>
    </ListPage>
  ),
};

export const MinimalNoActions: Story = {
  name: 'Minimal',
  render: () => (
    <ListPage>
      <ListPage.Header>
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <PageHeader.Title>Tags</PageHeader.Title>
          </PageHeader.Left>
          <PageHeader.Actions>
            <PageHeader.ActionGroup>
              <PageHeader.ActionGroup.Primary>
                <PageHeader.Action label="New tag">
                  <Plus />
                  New tag
                </PageHeader.Action>
              </PageHeader.ActionGroup.Primary>
            </PageHeader.ActionGroup>
          </PageHeader.Actions>
        </PageHeader>
      </ListPage.Header>
      <ListPage.Body>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Slug</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>News</TableCell>
              <TableCell>news</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </ListPage.Body>
    </ListPage>
  ),
};

export const WithViewBar: Story = {
  name: 'With view bar',
  render: () => (
    <ListPage>
      <ListPage.Header>
        <PageHeader blurredBackground={false} sticky={false}>
          <PageHeader.Left>
            <PageHeader.Title>
              Members
              <PageHeader.Count>{formatNumber(SAMPLE_MEMBERS.length)}</PageHeader.Count>
            </PageHeader.Title>
          </PageHeader.Left>
          <PageHeader.Actions>
            <PageHeader.ActionGroup>
              <InputGroup className="h-[34px] w-[240px]">
                <InputGroupAddon>
                  <Search className="size-4" strokeWidth={1.75} />
                </InputGroupAddon>
                <InputGroupInput
                  className="!h-[34px]"
                  placeholder="Search members..."
                  type="search"
                />
              </InputGroup>
              <PageHeader.Action label="Filter">
                <FilterIcon />
                Filter
              </PageHeader.Action>
              <PageHeader.ActionGroup.Primary>
                <PageHeader.Action label="Add member">
                  <Plus />
                  Add member
                </PageHeader.Action>
              </PageHeader.ActionGroup.Primary>
            </PageHeader.ActionGroup>
          </PageHeader.Actions>
        </PageHeader>
        <ViewBar>
          <ViewBar.Nav>
            <PageMenu defaultValue="overview" responsive>
              <PageMenuItem value="overview">
                <Gauge />
                Overview
              </PageMenuItem>
              <PageMenuItem value="newsletter">
                <Mail />
                Newsletter
              </PageMenuItem>
              <PageMenuItem value="growth">
                <Sprout />
                Growth
              </PageMenuItem>
            </PageMenu>
          </ViewBar.Nav>
          <ViewBar.Actions>
            <Button variant="outline">
              <CalendarDays className="size-4" />
              Last 30 days
            </Button>
          </ViewBar.Actions>
        </ViewBar>
      </ListPage.Header>
      <ListPage.Body>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Tier</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SAMPLE_MEMBERS.map((member) => (
              <TableRow key={member.id}>
                <TableCell>{member.name}</TableCell>
                <TableCell>{member.email}</TableCell>
                <TableCell>{member.tier}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ListPage.Body>
    </ListPage>
  ),
};

export const WithFilterBar: Story = {
  name: 'With filter bar',
  render: () => {
    const [filters, setFilters] = useState<Filter[]>([
      createFilter('memberStatus', 'is', ['complimentary']),
    ]);
    return (
      <ListPage>
        <ListPage.Header>
          <PageHeader blurredBackground={false} sticky={false}>
            <PageHeader.Left>
              <PageHeader.Title>
                Members
                <PageHeader.Count>{formatNumber(SAMPLE_MEMBERS.length)}</PageHeader.Count>
              </PageHeader.Title>
            </PageHeader.Left>
            <PageHeader.Actions>
              <PageHeader.ActionGroup>
                <InputGroup className="h-[34px] w-[240px]">
                  <InputGroupAddon>
                    <Search className="size-4" strokeWidth={1.75} />
                  </InputGroupAddon>
                  <InputGroupInput
                    className="!h-[34px]"
                    placeholder="Search members..."
                    type="search"
                  />
                </InputGroup>
                <PageHeader.Action label="Filter">
                  <FilterIcon />
                  Filter
                </PageHeader.Action>
                <PageHeader.ActionGroup.Primary>
                  <PageHeader.Action label="Add member">
                    <Plus />
                    Add member
                  </PageHeader.Action>
                </PageHeader.ActionGroup.Primary>
              </PageHeader.ActionGroup>
            </PageHeader.Actions>
          </PageHeader>
          <FilterBar>
            <Filters
              addButtonText="Add filter"
              clearButton={
                <FilterBar.Actions>
                  <FilterBar.Action variant="ghost" onClick={() => setFilters([])}>
                    Clear
                  </FilterBar.Action>
                  <FilterBar.Action variant="outline">Save view</FilterBar.Action>
                </FilterBar.Actions>
              }
              fields={memberStatusFields}
              filters={filters}
              showClearButton={true}
              onChange={setFilters}
            />
          </FilterBar>
        </ListPage.Header>
        <ListPage.Body>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Tier</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {SAMPLE_MEMBERS.map((member) => (
                <TableRow key={member.id}>
                  <TableCell>{member.name}</TableCell>
                  <TableCell>{member.email}</TableCell>
                  <TableCell>{member.tier}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListPage.Body>
      </ListPage>
    );
  },
};

export const LargeTitles: Story = {
  name: 'Large titles',
  parameters: {
    docs: {
      description: {
        story:
          'Resize the canvas between 1280px and 1400px to see the title and count scale with the gutter. Scroll 12px and stop. Both stay compact as you resize. Return to the top to restore their size for the current gutter.',
      },
    },
  },
  render: () => (
    <PageChromeProvider value={{ largeTitles: true }}>
      <div className="h-screen overflow-y-auto bg-background [--large-title-space:clamp(var(--page-gutter),calc(50vw_-_600px),100px)] [--page-gutter:40px]">
        <ListPage className="lg:px-(--large-title-space)">
          <ListPage.Header>
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>
                <PageHeader.Title>
                  Members
                  <PageHeader.Count>{formatNumber(SAMPLE_MEMBERS.length * 10)}</PageHeader.Count>
                </PageHeader.Title>
              </PageHeader.Left>
              <PageHeader.Actions>
                <PageHeader.ActionGroup>
                  <PageHeader.Action label="Filter">
                    <FilterIcon />
                    Filter
                  </PageHeader.Action>
                  <PageHeader.ActionGroup.Primary>
                    <PageHeader.Action label="Add member">
                      <Plus />
                      Add member
                    </PageHeader.Action>
                  </PageHeader.ActionGroup.Primary>
                </PageHeader.ActionGroup>
              </PageHeader.Actions>
            </PageHeader>
          </ListPage.Header>
          <ListPage.Body>
            <Table>
              <TableBody>
                {Array.from({ length: 10 }, (_, round) =>
                  SAMPLE_MEMBERS.map((member) => (
                    <TableRow key={`${round}-${member.id}`}>
                      <TableCell>{member.name}</TableCell>
                      <TableCell>{member.email}</TableCell>
                      <TableCell>{member.tier}</TableCell>
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </ListPage.Body>
        </ListPage>
      </div>
    </PageChromeProvider>
  ),
};
