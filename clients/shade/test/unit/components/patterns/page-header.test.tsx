import { PageHeader } from '@/components/patterns/page-header';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select } from '@/components/ui/select';
import { render, screen } from '../../utils/test-utils';

it('keeps header controls ghost and the primary action filled when forwarding trigger props', () => {
  const menuProps = { label: 'More', variant: 'dropdown' } as const;
  const selectProps = { label: 'Sort order', variant: 'secondary' } as const;
  const saveProps = { label: 'Save', variant: 'outline' } as const;
  render(
    <PageHeader.ActionGroup>
      <PageHeader.Action label="Preview">Preview</PageHeader.Action>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <PageHeader.Action {...menuProps}>More</PageHeader.Action>
        </DropdownMenuTrigger>
      </DropdownMenu>
      <Select>
        <PageHeader.SelectTrigger {...selectProps}>Newest first</PageHeader.SelectTrigger>
      </Select>
      <PageHeader.ActionGroup.Primary>
        <PageHeader.Action {...saveProps}>Save</PageHeader.Action>
      </PageHeader.ActionGroup.Primary>
    </PageHeader.ActionGroup>,
  );

  expect(screen.getByRole('button', { name: 'Preview' }).dataset.variant).toBe('ghost');
  expect(screen.getByRole('button', { name: 'More' }).dataset.variant).toBe('ghost');
  const sort = screen.getByRole('combobox', { name: 'Sort order' });
  expect(sort.dataset.variant).toBe('ghost');
  expect(sort.querySelector('svg')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' }).dataset.variant).toBe('default');
});
