import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderInApp } from '@test-utils/acceptance';
import {
  Button,
  RowPrimaryAction,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { ListRowMenu, ListRowMenuButton } from './list-row-menu';

async function renderTable(actionCount = 1) {
  const open = vi.fn<(name: string) => void>();
  const edit = vi.fn<(name: string) => void>();

  await renderInApp(
    <Table>
      <TableBody>
        {['First', 'Second'].map((name) => (
          <ListRowMenu
            key={name}
            actions={Array.from({ length: actionCount }, (_, index) => ({
              label: index ? 'Action ' + index : 'Edit',
              icon: <LucideIcon.Pencil />,
              onSelect: () => edit(name),
            }))}
          >
            <TableRow>
              <TableCell data-row-pinned>
                <RowPrimaryAction asChild>
                  <Button variant="link" onClick={() => open(name)}>
                    {name}
                  </Button>
                </RowPrimaryAction>
              </TableCell>
              <TableCell>
                <ListRowMenuButton label={`Actions for ${name}`} />
              </TableCell>
            </TableRow>
          </ListRowMenu>
        ))}
      </TableBody>
    </Table>,
    { labs: { admin7Design: true } },
  );
  return { open, edit };
}

describe('List row menu', () => {
  it.each(['right-click', 'button'])('highlights and acts on one row via %s', async (method) => {
    const { open, edit } = await renderTable();
    const rows = page.getByRole('row');
    const second = rows.nth(1);
    const [firstRow, secondRow] = rows.elements();
    if (method === 'right-click') {
      await second.click({ button: 'right' });
    } else {
      await second.hover();
      await page.getByRole('button', { name: 'Actions for Second' }).click();
    }
    const item = page.getByRole('menuitem', { name: 'Edit' });
    await expect.element(item).toBeVisible();
    expect(secondRow.getAttribute('data-selected')).toBe('true');
    expect(firstRow.hasAttribute('data-selected')).toBe(false);
    const cell = secondRow.querySelector('td')!;
    expect(getComputedStyle(cell, '::before').borderInlineStartWidth).toBe('2px');
    await item.click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(secondRow.hasAttribute('data-selected')).toBe(false);
    expect(edit).toHaveBeenCalledExactlyOnceWith('Second');
    expect(open).not.toHaveBeenCalled();
    await rows.first().click();
    expect(open).toHaveBeenCalledExactlyOnceWith('First');
  });

  it.each(['right-click', 'button'])(
    'scrolls long menus on short screens via %s',
    async (method) => {
      await page.viewport(600, 240);
      onTestFinished(() => page.viewport(1280, 800));
      const { edit } = await renderTable(9);
      const second = page.getByRole('row').nth(1);
      if (method === 'right-click') {
        await second.click({ button: 'right' });
      } else {
        await second.hover();
        await page.getByRole('button', { name: 'Actions for Second' }).click();
      }
      const menu = page.getByRole('menu');
      await expect.element(menu).toBeVisible();
      expect(menu.element().clientHeight).toBeLessThan(menu.element().scrollHeight);
      expect(getComputedStyle(menu.element()).overflowY).toBe('auto');
      await page.getByRole('menuitem').last().click();
      expect(edit).toHaveBeenCalledExactlyOnceWith('Second');
    },
  );

  it('opens from the keyboard and restores focus on Escape', async () => {
    const { open, edit } = await renderTable();
    const primary = page.getByRole('button', { name: 'Second', exact: true });
    (primary.element() as HTMLElement).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await expect.element(page.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(primary).toHaveFocus();
    expect(edit).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });
});
