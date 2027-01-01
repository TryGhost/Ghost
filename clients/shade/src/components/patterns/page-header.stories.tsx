import type { Meta, StoryObj } from '@storybook/react-vite';
import React from 'react';
import { ArrowUpDown, Ellipsis, Eye, Plus, Save, Search } from 'lucide-react';
import { PageHeader } from '@/components/patterns/page-header';
import { Filters, type Filter } from '@/components/patterns/filters';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectItem, SelectValue } from '@/components/ui/select';
import { Stack } from '@/components/primitives';
import { useShade } from '@/providers/shade-context';
import { formatNumber } from '@/utils';
import { Box } from '@/components/primitives/box';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';

const meta = {
  title: 'Patterns / Page Header',
  component: PageHeader,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Page titles and action groups with shared ordering, spacing, control and tooltip conventions. See the [Page header design contract](?path=/docs/patterns-page-header--design-contract) for construction rules and the Structure story below for a live example.',
      },
    },
  },
} satisfies Meta<typeof PageHeader>;

export default meta;
type Story = StoryObj<typeof PageHeader>;

function MoreActions() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <PageHeader.Action label="More actions" iconOnly>
          <Ellipsis />
        </PageHeader.Action>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem>Import members</DropdownMenuItem>
        <DropdownMenuItem>Export members</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SearchAction({ initialQuery = '' }: { initialQuery?: string }) {
  const { controlShape } = useShade();
  const [query, setQuery] = React.useState(initialQuery);
  const [expanded, setExpanded] = React.useState(!!initialQuery);
  const restoreTriggerFocus = React.useRef(false);
  if (!expanded && !query) {
    return (
      <PageHeader.Action
        ref={(button) => {
          if (button && restoreTriggerFocus.current) {
            button.focus();
            restoreTriggerFocus.current = false;
          }
        }}
        label="Search members"
        iconOnly
        onClick={() => setExpanded(true)}
      >
        <Search />
      </PageHeader.Action>
    );
  }
  return (
    <InputGroup className="w-44" shape={controlShape} variant="secondary">
      <InputGroupAddon>
        <Search />
      </InputGroupAddon>
      <InputGroupInput
        aria-label="Search members"
        placeholder="Search members..."
        value={query}
        autoFocus
        onBlur={() => {
          if (!query) {
            setExpanded(false);
          }
        }}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !query) {
            event.preventDefault();
            restoreTriggerFocus.current = true;
            setExpanded(false);
          }
        }}
      />
    </InputGroup>
  );
}

function MembersHeader({
  filtered = false,
  expandedSearch = false,
  mobile = false,
}: {
  filtered?: boolean;
  expandedSearch?: boolean;
  mobile?: boolean;
}) {
  const [filters, setFilters] = React.useState<Filter[]>(
    filtered ? [{ id: 'status', field: 'status', operator: 'is', values: ['paid'] }] : [],
  );
  const [barContainer, setBarContainer] = React.useState<HTMLDivElement | null>(null);
  const filterControls = (
    <Filters
      addButton={<Filters.Trigger />}
      barContainer={barContainer}
      fields={[
        { key: 'name', label: 'Name', type: 'text', placeholder: 'Enter name...' },
        {
          key: 'status',
          label: 'Status',
          type: 'select',
          options: [
            { value: 'paid', label: 'Paid' },
            { value: 'free', label: 'Free' },
          ],
        },
      ]}
      filters={filters}
      keyboardShortcut="f"
      onChange={setFilters}
    />
  );
  return (
    <Stack className="p-6" gap="md">
      <PageHeader blurredBackground={false} sticky={false}>
        <PageHeader.Left>
          <PageHeader.Title>
            Members<PageHeader.Count>{formatNumber(12345)}</PageHeader.Count>
            <PageHeader.Description>Readers and subscribers</PageHeader.Description>
          </PageHeader.Title>
        </PageHeader.Left>
        <PageHeader.Actions>
          <PageHeader.ActionGroup mobileMenuBreakpoint={mobile ? 10000 : 640}>
            <SearchAction initialQuery={expandedSearch ? 'Jamie' : ''} />
            <MoreActions />
            {filterControls}
            {mobile && (
              <PageHeader.ActionGroup.MobileMenu>
                <PageHeader.ActionGroup.MobileMenuTrigger>
                  <PageHeader.Action label="More actions" iconOnly>
                    <Ellipsis />
                  </PageHeader.Action>
                </PageHeader.ActionGroup.MobileMenuTrigger>
                <PageHeader.ActionGroup.MobileMenuContent>
                  <DropdownMenuItem>
                    <Search />
                    Search
                  </DropdownMenuItem>
                  <DropdownMenuItem>Filter members</DropdownMenuItem>
                </PageHeader.ActionGroup.MobileMenuContent>
              </PageHeader.ActionGroup.MobileMenu>
            )}
            <PageHeader.ActionGroup.Primary>
              <PageHeader.Action label="New member">
                <Plus />
                <span className="hidden sm:inline">New member</span>
              </PageHeader.Action>
            </PageHeader.ActionGroup.Primary>
          </PageHeader.ActionGroup>
        </PageHeader.Actions>
      </PageHeader>
      <Box ref={setBarContainer} className="empty:hidden" />
    </Stack>
  );
}

export const Structure: Story = {
  parameters: {
    docs: {
      description: {
        story:
          'Canonical action order: icon-only secondary actions, icon + label secondary actions, a gap, then a single primary action. Open menus and hover or Tab to inspect their states.',
      },
    },
  },
  render: () => <MembersHeader />,
};
export const Basic: Story = {
  parameters: {
    docs: {
      description: {
        story: 'A simple list can omit optional controls while preserving the same action slots.',
      },
    },
  },
  render: () => (
    <PageHeader>
      <PageHeader.Left>
        <PageHeader.Title>Posts</PageHeader.Title>
      </PageHeader.Left>
      <PageHeader.Actions>
        <PageHeader.ActionGroup>
          <PageHeader.Action label="Sort" tooltip>
            <ArrowUpDown />
            Newest first
          </PageHeader.Action>
          <PageHeader.ActionGroup.Primary>
            <PageHeader.Action label="New post">
              <Plus />
              New post
            </PageHeader.Action>
          </PageHeader.ActionGroup.Primary>
        </PageHeader.ActionGroup>
      </PageHeader.Actions>
    </PageHeader>
  ),
};
export const Subview: Story = {
  name: 'No primary action',
  parameters: {
    docs: {
      description: {
        story:
          'A header can contain only secondary actions. Keep their usual order and omit the primary-action gap.',
      },
    },
  },
  render: () => (
    <PageHeader>
      <PageHeader.Left>
        <PageHeader.Title>Page title</PageHeader.Title>
      </PageHeader.Left>
      <PageHeader.Actions>
        <PageHeader.ActionGroup>
          <Select defaultValue="newest">
            <PageHeader.SelectTrigger label="Sort order">
              <ArrowUpDown />
              <SelectValue />
            </PageHeader.SelectTrigger>
            <SelectContent>
              <SelectItem value="newest">Newest first</SelectItem>
              <SelectItem value="oldest">Oldest first</SelectItem>
            </SelectContent>
          </Select>
        </PageHeader.ActionGroup>
      </PageHeader.Actions>
    </PageHeader>
  ),
};
export const FilteredList: Story = {
  name: 'Active filters',
  parameters: {
    docs: {
      description: {
        story: 'Use Filter in the header or + after the active filters to add another condition.',
      },
    },
  },
  render: () => <MembersHeader filtered />,
};
export const ExpandedSearch: Story = {
  parameters: {
    docs: {
      description: {
        story: 'Search expands in place, focuses the input, and keeps a nonempty query visible.',
      },
    },
  },
  render: () => <MembersHeader expandedSearch />,
};
export const MobileMenu: Story = {
  parameters: {
    docs: {
      description: {
        story:
          'Secondary actions can collapse into an explicit mobile menu. Keep the primary accessible when its visible label is hidden.',
      },
    },
  },
  render: () => <MembersHeader mobile />,
};
export const DetailPage: Story = {
  name: 'Detail page',
  parameters: {
    docs: {
      description: {
        story:
          'Detail headers use the same controls with a breadcrumb and a single save action. The breadcrumb names the section and what the page does, level with the actions; the title below names the item.',
      },
    },
  },
  render: () => (
    <PageHeader>
      <PageHeader.Left>
        <PageHeader.Breadcrumb>
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href="#">Members</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Edit member</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </PageHeader.Breadcrumb>
        <PageHeader.Title>Jamie Larson</PageHeader.Title>
      </PageHeader.Left>
      <PageHeader.Actions>
        <PageHeader.ActionGroup>
          <MoreActions />
          <PageHeader.ActionGroup.Primary>
            <PageHeader.Action label="Save">
              <Save />
              Save
            </PageHeader.Action>
          </PageHeader.ActionGroup.Primary>
        </PageHeader.ActionGroup>
      </PageHeader.Actions>
    </PageHeader>
  ),
};
export const ShortcutTooltips: Story = {
  name: 'Shortcut tooltips',
  parameters: {
    docs: {
      description: {
        story:
          'A labelled action with a shortcut shows only its keys, since its text already names it. An icon-only action names itself before its keys.',
      },
    },
  },
  render: () => (
    <PageHeader>
      <PageHeader.Left>
        <PageHeader.Title>Editor</PageHeader.Title>
      </PageHeader.Left>
      <PageHeader.Actions>
        <PageHeader.ActionGroup>
          <PageHeader.Action label="Search" shortcut="/" iconOnly>
            <Search />
          </PageHeader.Action>
          <PageHeader.Action label="Preview" shortcut="⌘P">
            <Eye />
            Preview
          </PageHeader.Action>
        </PageHeader.ActionGroup>
      </PageHeader.Actions>
    </PageHeader>
  ),
};

export const DisabledActions: Story = {
  parameters: {
    docs: {
      description: {
        story:
          'Disabled controls retain their geometry and stay unavailable to pointer and keyboard activation.',
      },
    },
  },
  render: () => (
    <PageHeader.ActionGroup>
      <PageHeader.Action label="Search" disabled iconOnly>
        <Search />
      </PageHeader.Action>
      <PageHeader.Action label="Filter" disabled>
        <ArrowUpDown />
        Filter
      </PageHeader.Action>
      <PageHeader.ActionGroup.Primary>
        <PageHeader.Action label="New member" disabled>
          <Plus />
          New member
        </PageHeader.Action>
      </PageHeader.ActionGroup.Primary>
    </PageHeader.ActionGroup>
  ),
};

function BreadcrumbExample({ parent, current }: { parent: string; current: string }) {
  return (
    <Box className="max-w-2xl" padding="xl">
      <PageHeader blurredBackground={false} sticky={false}>
        <PageHeader.Left>
          <PageHeader.Breadcrumb>
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink href="#">{parent}</BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage>{current}</BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </PageHeader.Breadcrumb>
          <PageHeader.Title>Edit newsletter</PageHeader.Title>
        </PageHeader.Left>
        <PageHeader.Actions>
          <PageHeader.ActionGroup>
            <PageHeader.ActionGroup.Primary>
              <PageHeader.Action label="Save">
                <Save />
                Save
              </PageHeader.Action>
            </PageHeader.ActionGroup.Primary>
          </PageHeader.ActionGroup>
        </PageHeader.Actions>
      </PageHeader>
    </Box>
  );
}

export const LongBreadcrumb: Story = {
  parameters: {
    docs: {
      description: {
        story:
          'Use for a long current-page breadcrumb: it should ellipsize on one line without pushing the Save action out of view.',
      },
    },
  },
  render: () => (
    <BreadcrumbExample
      current="A very long newsletter name with publication updates, interviews, announcements and stories from our community"
      parent="Newsletters"
    />
  ),
};

export const LongParentBreadcrumb: Story = {
  parameters: {
    docs: {
      description: {
        story:
          'Use when parent and current breadcrumbs are both long: the parent is capped so the current page retains space. Resize to check both labels.',
      },
    },
  },
  render: () => (
    <BreadcrumbExample
      current="The weekly digest of community stories and upcoming events"
      parent="Publication newsletters and special editions for all our readers"
    />
  ),
};
