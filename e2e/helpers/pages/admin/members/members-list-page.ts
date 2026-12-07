import * as membersSel from '@tryghost/test-data/selectors/members';
import { AdminPage } from '@/admin-pages';
import { Download, JSHandle, Locator, Page } from '@playwright/test';
import { MemberViewPopover } from './member-view-popover';
import { readFileSync } from 'node:fs';

export interface ExportedFile {
  suggestedFilename: string;
  content: string;
}

const OPEN_MEMBER_ATTEMPTS = 3;
const OPEN_MEMBER_TIMEOUT_MS = 5_000;

export class MembersListPage extends AdminPage {
  readonly memberRows: Locator;
  /** The name link of every listed member, one per row, in the order the list shows them. */
  readonly memberNames: Locator;
  readonly searchInput: Locator;
  readonly actionsButton: Locator;
  readonly newMemberButton: Locator;
  readonly filterButton: Locator;
  readonly clearFiltersButton: Locator;
  readonly emptyState: Locator;
  readonly addYourselfButton: Locator;
  readonly importCsvLink: Locator;
  readonly noResults: Locator;
  readonly showAllButton: Locator;
  readonly loadMoreButton: Locator;
  readonly membersListScrollRoot: Locator;
  // One trigger beside Clear, named "Edit view" when the current filter exactly
  // matches a saved view and "Save view" otherwise.
  readonly saveViewButton: Locator;
  readonly editViewButton: Locator;
  readonly viewPopover: MemberViewPopover;
  readonly saveSegmentButton: Locator;
  readonly segmentNameInput: Locator;
  // Not part of this screen: openMemberByName reads it to tell a row click that landed
  // on the detail route from one the list navigated back out of.
  readonly memberDetailScreen: Locator;

  constructor(page: Page) {
    super(page);
    this.pageUrl = '/ghost/#/members';

    this.memberRows = page.getByTestId(membersSel.membersListItem);
    this.memberNames = this.memberRows.getByRole('link');
    this.searchInput = page.getByTestId(membersSel.membersSearchInput);
    this.actionsButton = page.getByTestId(membersSel.membersActions);
    this.newMemberButton = page.getByRole('link', { name: membersSel.newMemberLink });
    this.filterButton = page.getByRole('button', {
      name: new RegExp(`^(${membersSel.filterButton}|${membersSel.addFilterButton})$`),
    });
    this.clearFiltersButton = page.getByRole('button', { name: membersSel.clearFiltersButton });
    this.emptyState = page.getByText(membersSel.emptyStateText);
    this.addYourselfButton = page.getByRole('button', { name: membersSel.addYourselfButton });
    this.importCsvLink = page.getByRole('link', { name: membersSel.importCsvLink });
    this.noResults = page.getByText(membersSel.noResultsText);
    this.showAllButton = page.getByRole('button', { name: membersSel.showAllButton });
    this.loadMoreButton = page.getByRole('button', { name: membersSel.loadMoreButton });
    this.membersListScrollRoot = page.getByTestId(membersSel.membersListScrollRoot);
    this.saveViewButton = page.getByRole('button', { name: 'Save view', exact: true });
    this.editViewButton = page.getByRole('button', { name: 'Edit view', exact: true });
    this.viewPopover = new MemberViewPopover(page);
    this.saveSegmentButton = page.getByRole('button', { name: 'Save segment', exact: true });
    this.segmentNameInput = page.getByRole('textbox', { name: 'Segment name' });
    this.memberDetailScreen = page.getByTestId(membersSel.memberDetail);
  }

  getMemberByName(name: string): Locator {
    return this.memberRows.filter({
      has: this.page.getByRole('link', { name, exact: true }),
    });
  }

  getMemberLinkByName(name: string): Locator {
    return this.getMemberByName(name).getByRole('link', { name, exact: true });
  }

  async clickMemberByEmail(email: string): Promise<void> {
    await this.memberRows.filter({ hasText: email }).click();
  }

  /**
   * Open a member's detail screen from the list.
   *
   * The list writes its own query string back after something changes it — an import
   * applies its label filter on close — and a write that lands right after the row
   * click replaces the detail route with the list again, leaving the click with
   * nothing to show for it. Re-click when that happens instead of waiting out a
   * timeout on a screen the app navigated away from.
   */
  async openMemberByName(name: string): Promise<void> {
    const link = this.getMemberLinkByName(name);

    for (let attempt = 1; attempt <= OPEN_MEMBER_ATTEMPTS; attempt++) {
      await link.click();

      try {
        await this.memberDetailScreen.waitFor({
          state: 'visible',
          timeout: OPEN_MEMBER_TIMEOUT_MS,
        });
        return;
      } catch (error) {
        if (attempt === OPEN_MEMBER_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  async openActionsMenu(): Promise<void> {
    await this.actionsButton.click();
  }

  // Open the import modal from the Actions menu. The empty-state importCsvLink only
  // exists before the list has any members; once it does, import lives here.
  async openImport(): Promise<void> {
    await this.openActionsMenu();
    await this.getMenuItem(/Import members/).click();
  }

  async applyLabelFilter(labelName: string): Promise<void> {
    await this.addSearchableFilter('Label', labelName, labelName);
  }

  // Custom fields are named directly in the filter dropdown (their own group), so a
  // field is chosen by its name. For a composite field, pass a part; the rest of the
  // cascade (part, then operator, then value) lives in the filter pill. Operator
  // defaults to "is"; pass one to change it.
  async addCustomFieldFilter({
    field,
    value,
    values,
    part,
    operator,
  }: {
    field: string;
    value?: string;
    // For a part picked from a list (a country): the names to pick, any of.
    values?: string[];
    part?: string;
    operator?: string;
  }): Promise<void> {
    await this.filterButton.click();
    await this.page.getByRole('option', { name: field, exact: true }).click();

    if (part) {
      // The cascade segments are dropdown menus, so their choices are menuitems.
      await this.page.getByTestId('custom-field-filter-part').click();
      await this.page.getByRole('menuitem', { name: part, exact: true }).click();
    }

    if (operator) {
      // The operator lives in the pill after any part; its options carry the
      // display labels, e.g. "is set".
      await this.page.getByTestId('custom-field-filter-operator').click();
      await this.page.getByRole('menuitem', { name: operator, exact: true }).click();
    }

    if (value !== undefined) {
      await this.page.getByTestId('custom-field-filter-value').fill(value);
    }

    if (values) {
      await this.page.getByTestId('custom-field-filter-value').click();
      for (const name of values) {
        await this.page.getByPlaceholder('Search countries...').fill(name);
        await this.page.getByRole('option', { name, exact: true }).click();
      }
      await this.page.keyboard.press('Escape');
    }

    // Close the add-filter popover so the list re-queries.
    await this.page.keyboard.press('Escape');
  }

  /**
   * A column the list appends for the filter applied to it, taken from the accessible
   * table rather than the painted one.
   *
   * At desktop widths the header a reader sees is a sticky duplicate marked
   * `aria-hidden`, and the header carrying the real column semantics is the in-flow one,
   * collapsed to zero height so the two do not stack. So this locator resolves to a
   * header that is present and never visible, and asserting on it means asserting the
   * column exists. What the column is *showing* is asserted on the member's row.
   */
  getColumnHeader(label: string): Locator {
    return this.page.getByRole('columnheader', { name: label, exact: true });
  }

  /** The cell of one member's row holding the given text, whichever column it sits in. */
  getMemberCellWithText(name: string, text: string): Locator {
    return this.getMemberByName(name).getByRole('cell').filter({ hasText: text });
  }

  async getVisibleMemberCount(): Promise<number> {
    return await this.memberRows.count();
  }

  async getMaxRenderedIndex(): Promise<number> {
    return await this.memberRows.evaluateAll((rows) => {
      return rows.reduce((maxIndex, row) => {
        return Math.max(maxIndex, Number(row.getAttribute('data-index') || '-1'));
      }, -1);
    });
  }

  private async getMembersScrollParentHandle(): Promise<JSHandle<HTMLElement>> {
    return (await this.membersListScrollRoot.evaluateHandle((element) => {
      let node: Node | null = element;

      while (node) {
        if (node instanceof HTMLElement) {
          const overflowY = window.getComputedStyle(node).overflowY;
          const isScrollable = overflowY !== 'visible' && overflowY !== 'hidden';

          if (isScrollable && node.scrollHeight >= node.clientHeight) {
            return node;
          }
        }

        node = node.parentNode;
      }

      return document.body;
    })) as JSHandle<HTMLElement>;
  }

  async getScrollParentScrollTop(): Promise<number> {
    const scrollParent = await this.getMembersScrollParentHandle();

    try {
      return await scrollParent.evaluate((element) => element.scrollTop);
    } finally {
      await scrollParent.dispose();
    }
  }

  async scrollScrollParentBy(deltaY: number): Promise<void> {
    const scrollParent = await this.getMembersScrollParentHandle();

    try {
      await scrollParent.evaluate((element, pixels) => {
        element.scrollBy(0, pixels);
      }, deltaY);
    } finally {
      await scrollParent.dispose();
    }
  }

  async scrollUntilMaxRenderedIndexAtLeast(targetIndex: number): Promise<number> {
    let maxRenderedIndex = await this.getMaxRenderedIndex();

    for (let i = 0; i < 30 && maxRenderedIndex < targetIndex; i += 1) {
      await this.scrollScrollParentBy(4000);
      await this.page.waitForFunction(
        ({ previousMaxIndex, listItemTestId }) => {
          const rows = Array.from(document.querySelectorAll(`[data-testid="${listItemTestId}"]`));

          return rows.some(
            (row) => Number(row.getAttribute('data-index') || '-1') > previousMaxIndex,
          );
        },
        { previousMaxIndex: maxRenderedIndex, listItemTestId: membersSel.membersListItem },
      );
      maxRenderedIndex = await this.getMaxRenderedIndex();
    }

    return maxRenderedIndex;
  }

  async saveCurrentView(name: string): Promise<void> {
    await this.saveViewButton.click();
    await this.viewPopover.waitForPopover();
    await this.viewPopover.enterName(name);
    await this.viewPopover.save();
  }

  /** Renames the saved view that the current filter matches. */
  async renameCurrentView(name: string): Promise<void> {
    await this.editViewButton.click();
    await this.viewPopover.waitForPopover();
    await this.viewPopover.enterName(name);
    await this.viewPopover.save();
  }

  /** Deletes the saved view that the current filter matches, confirming when asked. */
  async deleteCurrentView(): Promise<void> {
    await this.editViewButton.click();
    await this.viewPopover.waitForPopover();
    await this.viewPopover.delete();
  }

  /** The NQL filter in the list's URL, or null when the list is unfiltered. */
  getUrlFilter(): string | null {
    return this.getHashRoute().params.filter ?? null;
  }

  async saveAsSegment(name: string): Promise<void> {
    await this.saveSegmentButton.click();
    await this.nameSegment(name);
  }

  async nameSegment(name: string): Promise<void> {
    await this.segmentNameInput.fill(name);
    await this.page.getByRole('button', { name: 'Save', exact: true }).click();
  }

  getMenuItem(name: string | RegExp): Locator {
    return this.page.getByRole('menuitem', { name });
  }

  async addFilter(fieldName: string, value: string): Promise<void> {
    await this.filterButton.click();
    await this.page.getByRole('option', { name: fieldName, exact: true }).click();

    const placeholder =
      membersSel.textFilterFields[fieldName as keyof typeof membersSel.textFilterFields];
    if (placeholder) {
      await this.page.getByRole('textbox', { name: placeholder }).fill(value);
    } else {
      // For select-based filters (Label, Status, etc.)
      await this.page.getByRole('option', { name: value, exact: true }).click();
    }
  }

  async addSearchableFilter(
    fieldName: string,
    searchText: string,
    optionName: string,
  ): Promise<void> {
    await this.filterButton.click();
    await this.page.getByRole('option', { name: fieldName, exact: true }).click();
    await this.page
      .getByPlaceholder(`Search ${fieldName.toLowerCase()}...`)
      .pressSequentially(searchText);
    await this.page.getByRole('option', { name: optionName }).click();
  }

  async addMultiselectFilter(fieldName: string, values: string[]): Promise<void> {
    await this.filterButton.click();
    await this.page.getByRole('option', { name: fieldName, exact: true }).click();

    // First selection: happens inside the add-filter popover (inline options).
    // Selecting an option creates the filter and closes the popover.
    await this.page.getByRole('option', { name: values[0], exact: true }).click();

    if (values.length > 1) {
      // Subsequent selections: click the filter value button to open
      // the filter's own combobox popover, then select additional options.
      const filterItem = this.getFilterItem(fieldName);
      await filterItem.getByRole('button', { name: values[0] }).click();

      for (let i = 1; i < values.length; i++) {
        await this.selectMultiselectOption(values[i]);
      }

      // Close the popover
      await this.page.keyboard.press('Escape');
    }
  }

  async selectMultiselectOption(value: string): Promise<void> {
    // Options may contain additional text (e.g. edit buttons with aria-labels),
    // so match by option role containing the value text rather than exact match.
    const escaped = value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
    await this.page.getByRole('option', { name: new RegExp(String.raw`^${escaped}\b`) }).click();
  }

  get multiselectSearchInput(): Locator {
    return this.page.locator('[cmdk-input]');
  }

  async searchMultiselectOptions(query: string): Promise<void> {
    await this.multiselectSearchInput.fill(query);
  }

  get editLabelInput(): Locator {
    return this.page.locator('[data-edit-row] input');
  }

  /** Every filter pill in the filter bar, one per filter applied to the list. */
  get filterItems(): Locator {
    return this.page.locator('[data-slot="filter-item"]');
  }

  getFilterItem(fieldName: string): Locator {
    return this.filterItems.filter({ hasText: fieldName });
  }

  async removeFilter(fieldName: string): Promise<void> {
    await this.getFilterItem(fieldName).getByRole('button', { name: 'Remove filter' }).click();
  }

  async openFilterValue(fieldName: string): Promise<void> {
    const filterItem = this.getFilterItem(fieldName);
    // The filter item contains: field label, operator button, value button, remove button.
    // The value button is the one that's not the operator dropdown and not the remove button.
    await filterItem.locator('button:not([data-slot="filters-remove"])').last().click();
  }

  async exportMembers(): Promise<ExportedFile> {
    const download = await this.exportMembersData();
    const suggestedFilename = download.suggestedFilename();
    const downloadPath = await download.path();
    const downloadContent = readFileSync(downloadPath as string, 'utf-8');

    return {
      suggestedFilename,
      content: downloadContent,
    };
  }

  async exportMembersData(): Promise<Download> {
    const downloadPromise = this.page.waitForEvent('download');
    await this.getMenuItem(/Export/).click();
    return await downloadPromise;
  }
}
