import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { EditorView } from '@uiw/react-codemirror';

import {
  configResponse,
  currentRoute,
  defaultThemesResponse,
  fakeAdminEndpoint,
  fakeEditSettings,
  fakeSettingsScreens,
  fakeSiteWithLinks,
  fakeThemes,
  fakeThemeUpload,
  renderAdminApp,
  theme,
  type Theme,
} from '@test-utils/acceptance';
import { STICKY_FOOTER_TESTID } from '@/settings/components/confirmation-modal';
import { THEME_PROBLEM_LIST_TESTID } from '@/settings/site/theme/theme-validation-details';
import { settingsScreen } from '@/settings/settings.screen';

function themes(): Theme[] {
  return defaultThemesResponse().themes;
}

function fakeThemeWorld(): Theme[] {
  fakeSettingsScreens();
  const installed = themes();
  fakeThemes(installed);
  return installed;
}

function themeLimits(allowlist: string[], error: string) {
  const config = configResponse();
  config.config.hostSettings = {
    limits: { customThemes: { allowlist, error } },
  };
  return { boot: { browseConfig: { response: config } } };
}

async function archiveBuffer(): Promise<ArrayBuffer> {
  const fixture = new URL('../../../test-utils/acceptance/fixtures/theme.zip', import.meta.url);
  return await fetch(fixture).then((response) => response.arrayBuffer());
}

async function fakeThemeDownload(name: string): Promise<void> {
  fakeAdminEndpoint('GET', `/themes/${name}/download/`, await archiveBuffer(), {
    contentType: 'application/zip',
  });
}

function themeProblem(overrides: {
  code: string;
  level?: string;
  rule?: string;
  details?: string;
  fatal?: boolean;
}) {
  return {
    level: 'warning',
    rule: 'Replace {{@blog.url}} with {{@site.url}}',
    details:
      'The helper {{@blog.url}} is deprecated and will be removed in a future version of Ghost.',
    failures: [{ ref: 'default.hbs', message: 'line 12' }],
    fatal: false,
    ...overrides,
  };
}

function installedTheme(name: string) {
  return settingsScreen.themeListItems().filter({ hasText: new RegExp(name, 'i') });
}

async function uploadThemeFile(file: File): Promise<void> {
  const prompt = page.getByText('Click to select or drag & drop zip file', { exact: true });
  await expect.element(prompt).toBeVisible();
  const input = prompt.element().parentElement?.querySelector('input[type=file]');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('Theme upload input was not rendered');
  }
  await page.elementLocator(input).upload(file);
}

/** Whole-pixel distance between two box edges; 0 means flush, either way round. */
function edgeGap(a: number, b: number): number {
  return Math.abs(Math.round(a - b));
}

/** Line height as a multiple of font size, so sizes of different scale compare. */
function lineRatio(style: CSSStyleDeclaration): number {
  return parseFloat(style.lineHeight) / parseFloat(style.fontSize);
}

/** The one `<code>` in the open dialog reading exactly `text`. */
function codeSpan(text: string): HTMLElement {
  const dialog = settingsScreen.confirmationModal().element();
  const match = [...dialog.querySelectorAll('code')].find((node) => node.textContent === text);
  if (!match) {
    throw new Error(`No <code> reading ${text} was rendered`);
  }
  return match;
}

/** Every bordered problem list in the open dialog, in document order. */
function problemLists(): HTMLElement[] {
  const dialog = settingsScreen.confirmationModal().element();
  return [...dialog.querySelectorAll<HTMLElement>(`[data-testid="${THEME_PROBLEM_LIST_TESTID}"]`)];
}

/**
 * Replaces the editor's contents through CodeMirror itself. Playwright's
 * `fill()` costs ~2s per freshly mounted editor here; a transaction drives the
 * same onChange path in ~50ms.
 */
async function editorTextbox() {
  const editor = settingsScreen.themeCodeEditorModal().getByRole('textbox').first();
  await expect.element(editor).toBeVisible();
  return Object.assign(editor, {
    setContent: (text: string) => {
      const view = EditorView.findFromDOM(editor.element() as HTMLElement);
      if (!view) {
        throw new Error('CodeMirror EditorView not found for the theme editor');
      }
      view.focus();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    },
  });
}

/**
 * Cmd/Ctrl+S where a keypress lands: on the focused element, so window
 * listeners see it in capture and bubble order. Dispatched on window itself,
 * every listener would run in registration order instead.
 */
function pressSaveShortcut(): void {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }),
  );
}

describe('Theme settings', () => {
  it('activates an installed official theme and updates another', async () => {
    const installed = fakeThemeWorld();
    const casper = installed.find((item) => item.name === 'casper')!;
    const activateApi = fakeAdminEndpoint('PUT', '/themes/casper/activate/', {
      themes: [{ ...casper, active: true }],
    });
    const installApi = fakeAdminEndpoint('POST', /^\/themes\/install\/\?/, {
      themes: [theme({ name: 'edition' })],
    });
    await renderAdminApp('/settings/design/change-theme', {
      boot: {
        browseActiveTheme: { response: { themes: [installed.find((item) => item.active)!] } },
      },
    });

    const modal = settingsScreen.themeModal();
    await modal.getByRole('button', { name: /Casper/ }).click();
    await modal.getByRole('button', { name: 'Activate Casper' }).click();
    await settingsScreen.confirmationModal().getByRole('button', { name: 'Activate' }).click();
    await expect
      .element(settingsScreen.successToast())
      .toMatchTextContent(/casper is now your active theme/i);
    expect(activateApi.requests).toHaveLength(1);

    // The success toast can arrive before the previous picker has closed.
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);
    await expect(modal).toHaveCount(0);
    await settingsScreen.theme().getByRole('button', { name: 'Change theme' }).click();
    const reopenedModal = settingsScreen.themeModal();
    await reopenedModal.getByRole('button', { name: /Edition/ }).click();
    await reopenedModal.getByRole('button', { name: 'Update Edition' }).click();
    await expect.element(settingsScreen.confirmationModal()).toMatchTextContent(/overwrite/i);
    await settingsScreen.confirmationModal().getByRole('button', { name: 'Overwrite' }).click();
    await expect.poll(() => installApi.lastRequest?.url).toContain('ref=TryGhost%2FEdition');
  });

  it('keeps Admin where it is when a link in a theme preview targets the window above it', async () => {
    fakeThemeWorld();
    const site = await fakeSiteWithLinks('https://demo.ghost.io');
    await renderAdminApp('/settings/design/change-theme');

    const modal = settingsScreen.themeModal();
    await modal.getByRole('button', { name: /Casper/ }).click();
    await site.followLinks(modal.getByTitle('Theme preview'));

    await expect.poll(site.lastPage).toBe('https://demo.ghost.io/next/');
    expect(site.topStayed()).toBe(true);
  });

  it('lists a theme once after updating it', async () => {
    const installed = fakeThemeWorld();
    const edition = installed.find((item) => item.name === 'edition')!;
    fakeAdminEndpoint('POST', /^\/themes\/install\/\?/, { themes: [edition] });
    await renderAdminApp('/settings/design/change-theme');

    const modal = settingsScreen.themeModal();
    await modal.getByRole('button', { name: /Edition/ }).click();
    await modal.getByRole('button', { name: 'Update Edition' }).click();
    await settingsScreen.confirmationModal().getByRole('button', { name: 'Overwrite' }).click();
    await settingsScreen.confirmationModal().getByRole('button', { name: 'Close' }).click();
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);

    await modal.getByRole('button', { name: 'Change theme' }).click();
    await modal.getByRole('tab', { name: 'Installed' }).click();
    await expect(settingsScreen.themeListItems()).toHaveCount(2);
    await expect(installedTheme('edition')).toHaveCount(1);
  });

  it('manages installed themes', async () => {
    const installed = fakeThemeWorld();
    const casper = installed.find((item) => item.name === 'casper')!;
    const activateApi = fakeAdminEndpoint('PUT', '/themes/casper/activate/', {
      themes: [{ ...casper, active: true }],
    });
    const deleteApi = fakeAdminEndpoint('DELETE', '/themes/edition/', {});
    const downloadApi = fakeAdminEndpoint(
      'GET',
      '/themes/casper/download',
      new Response(null, { status: 204 }),
    );
    await renderAdminApp('/settings/design/change-theme');

    const modal = settingsScreen.themeModal();
    await modal.getByRole('tab', { name: 'Installed' }).click();
    await expect(settingsScreen.themeListItems()).toHaveCount(2);
    await installedTheme('casper').getByRole('button', { name: 'Activate' }).click();
    await expect.element(installedTheme('casper')).toMatchTextContent(/Active/);
    expect(activateApi.requests).toHaveLength(1);

    await installedTheme('casper').getByRole('button', { name: 'Menu' }).click();
    await settingsScreen.menuItem('Download').click();
    await expect
      .poll(() => document.querySelector<HTMLIFrameElement>('iframe#iframeDownload')?.src)
      .toMatch(/\/api\/admin\/themes\/casper\/download/);
    await expect.poll(() => downloadApi.requests.length).toBe(1);

    await installedTheme('edition').getByRole('button', { name: 'Menu' }).click();
    await settingsScreen.menuItem('Delete').click();
    await settingsScreen.confirmationModal().getByRole('button', { name: 'Delete' }).click();
    await expect(settingsScreen.themeListItems()).toHaveCount(1);
    expect(deleteApi.requests).toHaveLength(1);
  });

  it('closes an installed-theme menu with Escape without closing the theme modal', async () => {
    fakeThemeWorld();
    await renderAdminApp('/settings/design/change-theme');

    const modal = settingsScreen.themeModal();
    await modal.getByRole('tab', { name: 'Installed' }).click();
    await installedTheme('casper').getByRole('button', { name: 'Menu' }).click();
    await expect.element(settingsScreen.menuItem('Download')).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect(settingsScreen.menuItem('Download')).toHaveCount(0);
    await expect.element(modal).toBeVisible();
    await expect.poll(currentRoute).toBe('/settings/design/change-theme');
  });

  it('uploads a theme archive', async () => {
    fakeThemeWorld();
    const uploaded = theme({ name: 'mytheme' });
    const uploadApi = fakeThemeUpload([uploaded]);
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'theme.zip', { type: 'application/zip' }));

    await expect
      .element(settingsScreen.confirmationModal())
      .toMatchTextContent('mytheme was uploaded successfully. Do you want to activate it?');
    expect(uploadApi.requests).toHaveLength(1);
  });

  it('summarises non-blocking issues on the installed-theme dialog', async () => {
    fakeThemeWorld();
    const uploaded = theme({
      name: 'mytheme',
      errors: [
        themeProblem({
          code: 'GS005-TPL-ERR',
          level: 'error',
          rule: 'Templates must contain valid Handlebars',
        }),
      ],
      warnings: [
        themeProblem({ code: 'GS001-DEPR-PURL', rule: 'Replace {{@blog.url}} with {{@site.url}}' }),
        themeProblem({ code: 'GS002-DISQUS-ID', rule: 'Disqus id should be present' }),
      ],
    });
    fakeThemeUpload([uploaded]);
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const installedModal = settingsScreen.confirmationModal();
    // Errors and warnings are merged into one list, so the sentence says
    // "issues" rather than contradicting the "1 error" in the heading.
    await expect
      .element(installedModal)
      .toMatchTextContent(
        'mytheme was uploaded, but it has some issues. Do you want to activate it?',
      );
    await expect.element(installedModal).toMatchTextContent('1 error, 2 warnings');
    // Errors are the only severity that restricts anything, so only they are
    // explained — and the button says what activating now would accept.
    await expect
      .element(installedModal)
      .toMatchTextContent('Highly recommended to fix, functionality could be restricted');
    await expect
      .element(installedModal.getByRole('button', { name: 'Activate with errors' }))
      .toBeVisible();

    // A summary that says "error" can't be headed by a warning-coloured
    // icon: it takes the same red as the ERROR badge in the list below.
    const heading = installedModal.element().querySelector('h3')!;
    const badge = installedModal.getByText('Error', { exact: true }).element();
    expect(getComputedStyle(heading.querySelector('svg')!).color).toBe(
      getComputedStyle(badge).color,
    );

    // The gscan code sits on the same row as the badge, so the two read as
    // one line rather than the code out-sizing the label beside it.
    const problemCode = installedModal.getByText('GS005-TPL-ERR', { exact: true }).element();
    expect(getComputedStyle(problemCode).fontSize).toBe(getComputedStyle(badge).fontSize);

    // Every issue is listed up front; each one expands on its own.
    await expect(installedModal.getByRole('button', { name: /GS001-DEPR-PURL/ })).toHaveCount(1);
    await expect(installedModal.getByText(/deprecated/)).toHaveCount(0);
    await installedModal.getByRole('button', { name: /GS001-DEPR-PURL/ }).click();
    await expect.element(installedModal.getByText(/deprecated/)).toBeVisible();
    await expect.element(installedModal).toMatchTextContent('Affected files');
  });

  it("flips an expanding issue row's chevron a single half turn", async () => {
    fakeThemeWorld();
    fakeThemeUpload([
      theme({ name: 'mytheme', warnings: [themeProblem({ code: 'GS001-DEPR-PURL' })] }),
    ]);
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const row = settingsScreen.confirmationModal().getByRole('button', { name: /GS001-DEPR-PURL/ });
    await expect.element(row).toBeVisible();
    const chevron = () => (row.element() as HTMLElement).querySelector('svg')!;
    expect(getComputedStyle(chevron()).rotate).toBe('none');

    await row.click();

    await expect.poll(() => getComputedStyle(chevron()).rotate).toBe('180deg');
    // Nothing may add a second rotation on top of that one.
    expect(getComputedStyle(chevron()).transform).toBe('none');
  });

  it("chips gscan's inline code without letting the element code rule through", async () => {
    fakeThemeWorld();
    fakeThemeUpload([
      theme({
        name: 'mytheme',
        warnings: [
          themeProblem({
            code: 'GS001-DEPR-PURL',
            rule: 'Replace <code>{{@blog.url}}</code> with <code>{{@site.url}}</code>',
            details: 'The <code>{{@blog.title}}</code> helper is deprecated.',
          }),
        ],
      }),
    ]);
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const row = settingsScreen.confirmationModal().getByRole('button', { name: /GS001-DEPR-PURL/ });
    await expect.element(row).toBeVisible();
    await row.click();
    await expect.element(settingsScreen.confirmationModal().getByText(/deprecated/)).toBeVisible();

    // gscan's own markup: a grey chip, sized and coloured by the line it sits
    // on rather than by the element rule, and never broken across two lines.
    for (const text of ['{{@blog.url}}', '{{@blog.title}}']) {
      const code = codeSpan(text);
      const surrounding = getComputedStyle(code.parentElement!);
      const style = getComputedStyle(code);
      expect(style.fontFamily).toContain('mono');
      expect(style.color).toBe(surrounding.color);
      // A step down, since mono reads larger than the text it sits in.
      expect(parseFloat(style.fontSize)).toBeLessThan(parseFloat(surrounding.fontSize));
      // The element rule's `line-height: 1em` computes to exactly the font size.
      expect(style.lineHeight).not.toBe(style.fontSize);
      expect(lineRatio(style)).toBeCloseTo(lineRatio(surrounding), 2);
      expect(style.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
      expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThan(0);
      expect(parseFloat(style.paddingLeft)).toBeGreaterThan(0);
      expect(style.whiteSpace).toBe('nowrap');
      // The element rule's border and pink must still lose.
      expect(style.borderTopWidth).toBe('0px');
      expect(style.verticalAlign).toBe('baseline');
    }

    // An affected file gets the same chip as the mono in the details above it.
    const filenameCode = codeSpan('default.hbs');
    const filename = getComputedStyle(filenameCode);
    const detailsCode = getComputedStyle(codeSpan('{{@blog.title}}'));
    expect(filename.backgroundColor).toBe(detailsCode.backgroundColor);
    expect(filename.borderTopLeftRadius).toBe(detailsCode.borderTopLeftRadius);
    expect(filename.paddingLeft).toBe(detailsCode.paddingLeft);
    expect(filename.borderTopWidth).toBe('0px');
    expect(filename.verticalAlign).toBe('baseline');
    expect(filename.fontSize).toBe(detailsCode.fontSize);
    expect(filename.fontFamily).toBe(detailsCode.fontFamily);
    expect(filename.fontWeight).toBe(detailsCode.fontWeight);
    // Same foreground as the line it sits on, i.e. not the element rule's pink.
    expect(filename.color).toBe(getComputedStyle(filenameCode.parentElement!).color);
  });

  it('keeps the installed-theme dialog open when activation fails', async () => {
    fakeThemeWorld();
    const uploaded = theme({ name: 'mytheme' });
    fakeThemeUpload([uploaded]);
    const activateApi = fakeAdminEndpoint(
      'PUT',
      '/themes/mytheme/activate/',
      {
        errors: [{ message: 'Theme activation failed' }],
      },
      { status: 422 },
    );
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const installedModal = settingsScreen.confirmationModal();
    await installedModal.getByRole('button', { name: 'Activate theme' }).click();

    await expect.element(installedModal).toBeVisible();
    await expect.element(settingsScreen.errorToast()).toMatchTextContent('Theme activation failed');
    await expect.poll(currentRoute).toBe('/settings/design/change-theme');
    expect(activateApi.requests).toHaveLength(1);
  });

  it('seats the sticky footer flush against the issue list, with no empty band and no shadow rule', async () => {
    fakeThemeWorld();
    fakeThemeUpload([
      theme({
        name: 'mytheme',
        errors: [
          themeProblem({
            code: 'GS005-TPL-ERR',
            level: 'error',
            rule: 'Templates must contain valid Handlebars',
          }),
        ],
        // Enough rows that the dialog scrolls, so the footer both
        // floats mid-scroll and lands in flow at the bottom.
        warnings: Array.from({ length: 8 }, (_, index) =>
          themeProblem({ code: `GS10${index}-DEPR-PURL` }),
        ),
      }),
    ]);
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const dialog = settingsScreen.confirmationModal();
    await expect.element(dialog).toMatchTextContent('1 error, 8 warnings');

    const scroller = dialog.element() as HTMLElement;
    const [list] = problemLists();
    const footer = scroller.querySelector<HTMLElement>(`[data-testid="${STICKY_FOOTER_TESTID}"]`)!;
    // The part of the footer the buttons sit in; the rest is decoration.
    const okButton = dialog.getByTestId('ok-modal').element();
    const mask = [...footer.children].find((part) => part.contains(okButton)) as HTMLElement;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    expect(getComputedStyle(mask).backgroundColor).not.toMatch(/rgba\(.*, 0\)$/);

    // StickyFooter's decorative scroll rule lands as a hairline across the
    // buttons here, so it must not render — and nothing may replace it.
    const rule = footer.lastElementChild as HTMLElement;
    expect(rule).not.toBe(mask);
    expect(getComputedStyle(rule).boxShadow).not.toBe('none');
    expect(getComputedStyle(rule).display).toBe('none');
    expect(rule.getBoundingClientRect().height).toBe(0);
    for (const part of [footer, ...footer.children]) {
      if (part !== rule) {
        expect(getComputedStyle(part).boxShadow).toBe('none');
      }
    }

    // Mid-scroll: pinned to the scroll port, rows running underneath.
    scroller.scrollTop = Math.floor((scroller.scrollHeight - scroller.clientHeight) / 2);
    await expect
      .poll(() => Math.round(mask.getBoundingClientRect().bottom))
      .toBe(Math.round(scroller.getBoundingClientRect().bottom));
    await expect.poll(() => Math.round(mask.getBoundingClientRect().height)).toBe(84);
    expect(list.getBoundingClientRect().bottom).toBeGreaterThan(mask.getBoundingClientRect().top);

    // Scrolled to the end the footer returns to flow and must close up:
    // slack anywhere in its 84px box reads as an empty band.
    scroller.scrollTop = scroller.scrollHeight;
    await expect
      .poll(() => edgeGap(mask.getBoundingClientRect().top, list.getBoundingClientRect().bottom))
      .toBe(0);
    expect(
      edgeGap(footer.getBoundingClientRect().bottom, scroller.getBoundingClientRect().bottom),
    ).toBe(0);
    expect(
      edgeGap(mask.getBoundingClientRect().bottom, footer.getBoundingClientRect().bottom),
    ).toBe(0);
    expect(Math.round(mask.getBoundingClientRect().height)).toBe(84);
  });

  it('reports blocking upload errors and re-opens the upload dialog from the error dialog', async () => {
    fakeThemeWorld();
    const uploadApi = fakeAdminEndpoint(
      'POST',
      '/themes/upload/',
      {
        errors: [
          { message: 'Theme is not compatible or contains errors.', details: 'Missing index.hbs' },
        ],
      },
      { status: 422 },
    );
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const errorModal = settingsScreen.confirmationModal();
    await expect.element(errorModal).toMatchTextContent('Theme not uploaded');
    await expect
      .element(errorModal)
      .toMatchTextContent("mytheme couldn't be uploaded. Fix the errors below and try again.");
    await expect.element(errorModal).toMatchTextContent('Missing index.hbs');
    expect(uploadApi.requests).toHaveLength(1);

    await errorModal.getByRole('button', { name: 'Re-upload' }).click();
    await expect
      .element(page.getByText('Click to select or drag & drop zip file', { exact: true }))
      .toBeVisible();
    await expect(page.getByText('Theme not uploaded')).toHaveCount(0);
  });

  it('keeps the existing theme listed when an overwriting upload fails', async () => {
    fakeThemeWorld();
    fakeAdminEndpoint(
      'POST',
      '/themes/upload/',
      {
        errors: [
          { message: 'Theme is not compatible or contains errors.', details: 'Missing index.hbs' },
        ],
      },
      { status: 422 },
    );
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'edition.zip', { type: 'application/zip' }));
    await settingsScreen.confirmationModal().getByRole('button', { name: 'Overwrite' }).click();

    const errorModal = settingsScreen.confirmationModal();
    await expect.element(errorModal).toMatchTextContent('Theme not uploaded');
    await errorModal.getByRole('button', { name: 'Cancel' }).click();
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);

    await expect(settingsScreen.themeListItems()).toHaveCount(2);
    await expect.element(installedTheme('edition')).toBeVisible();
  });

  it('tells a blocking problem apart from the errors reported alongside it', async () => {
    fakeThemeWorld();
    fakeAdminEndpoint(
      'POST',
      '/themes/upload/',
      {
        errors: [
          {
            message: 'Theme is not compatible or contains errors.',
            details: {
              errors: [
                themeProblem({
                  code: 'GS010-PJ-REQ',
                  level: 'error',
                  rule: 'package.json must be present',
                  fatal: true,
                }),
                themeProblem({
                  code: 'GS005-TPL-ERR',
                  level: 'error',
                  rule: 'Templates must contain valid Handlebars',
                }),
              ],
            },
          },
        ],
      },
      { status: 422 },
    );
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'mytheme.zip', { type: 'application/zip' }));

    const errorModal = settingsScreen.confirmationModal();
    await expect.element(errorModal).toMatchTextContent('Theme not uploaded');

    // Both groups are errors; only one stopped the upload.
    const lists = problemLists();
    expect(lists).toHaveLength(2);
    expect(lists[0].textContent).toContain('GS010-PJ-REQ');
    expect(lists[0].textContent).toContain('Blocking');
    expect(lists[0].textContent).not.toContain('Error');
    expect(lists[1].textContent).toContain('GS005-TPL-ERR');
    expect(lists[1].textContent).toContain('Error');
    expect(lists[1].textContent).not.toContain('Blocking');

    // Both read as shouted labels — the difference is the word, not the style.
    const blocking = errorModal.getByText('Blocking', { exact: true }).element();
    const error = errorModal.getByText('Error', { exact: true }).element();
    expect(getComputedStyle(blocking).textTransform).toBe('uppercase');
    expect(getComputedStyle(blocking).backgroundColor).toBe(
      getComputedStyle(error).backgroundColor,
    );
    // The blocking group is stated first.
    expect(blocking.getBoundingClientRect().top).toBeLessThan(error.getBoundingClientRect().top);
  });

  it('reports blocking activation errors for an installed theme', async () => {
    fakeThemeWorld();
    const activateApi = fakeAdminEndpoint(
      'PUT',
      '/themes/casper/activate/',
      {
        errors: [
          { message: 'Theme is not compatible or contains errors.', details: 'Missing post.hbs' },
        ],
      },
      { status: 422 },
    );
    await renderAdminApp('/settings/design/change-theme');

    const modal = settingsScreen.themeModal();
    await modal.getByRole('tab', { name: 'Installed' }).click();
    await installedTheme('casper').getByRole('button', { name: 'Activate' }).click();

    const errorModal = settingsScreen.confirmationModal();
    await expect.element(errorModal).toMatchTextContent('Theme not activated');
    await expect.element(errorModal).toMatchTextContent('Missing post.hbs');
    expect(activateApi.requests).toHaveLength(1);

    await errorModal.getByRole('button', { name: 'Cancel' }).click();
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);
    await expect.element(modal).toBeVisible();
  });

  it('prevents uploading an archive over a built-in theme', async () => {
    fakeThemeWorld();
    const uploadApi = fakeThemeUpload([theme({ name: 'source' })]);
    const buffer = await archiveBuffer();
    await renderAdminApp('/settings/design/change-theme');

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await uploadThemeFile(new File([buffer], 'source.zip', { type: 'application/zip' }));

    await expect.element(settingsScreen.confirmationModal()).toMatchTextContent(/Upload failed/i);
    await expect
      .element(settingsScreen.confirmationModal())
      .toMatchTextContent(/cannot be overwritten/i);
    expect(uploadApi.requests).toHaveLength(0);
  });

  it('loads the code editor and saves a changed theme', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    const uploadApi = fakeThemeUpload([theme({ name: 'edition', active: true })]);
    await renderAdminApp('/settings/theme/edit/edition');

    const modal = settingsScreen.themeCodeEditorModal();
    await expect.element(modal).toMatchTextContent(/Edit theme/);
    await expect.element(modal).toMatchTextContent(/json/i);
    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await expect.element(modal).toMatchTextContent(/1 file modified/);
    await modal.getByRole('button', { name: 'Save' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Replace theme' })
      .click();

    await expect.element(settingsScreen.successToast()).toMatchTextContent(/Theme saved/i);
    expect(uploadApi.requests).toHaveLength(1);
  });

  it('runs the current save flow from the keyboard shortcut', async () => {
    fakeThemeWorld();
    // The editor shortcut currently propagates to the settings form too;
    // keep that pre-existing request in the declared world (follow-up).
    fakeEditSettings();
    await fakeThemeDownload('edition');
    const uploadApi = fakeThemeUpload([theme({ name: 'edition', active: true })]);
    await renderAdminApp('/settings/theme/edit/edition');

    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await expect
      .element(settingsScreen.themeCodeEditorModal())
      .toMatchTextContent(/1 file modified/);
    pressSaveShortcut();
    await expect.element(settingsScreen.themeEditorConfirmModal()).toBeVisible();
    pressSaveShortcut();
    await expect(settingsScreen.themeEditorConfirmModal()).toHaveCount(1);
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Replace theme' })
      .click();

    await expect.element(settingsScreen.successToast()).toMatchTextContent(/Theme saved/i);
    expect(uploadApi.requests).toHaveLength(1);
  });

  it('surfaces server-side archive limit details', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    fakeAdminEndpoint(
      'POST',
      '/themes/upload/',
      {
        errors: [
          {
            message: 'Zip entry exceeds maximum uncompressed size.',
            errorType: 'UnsupportedMediaTypeError',
            code: 'ENTRY_TOO_LARGE',
            errorDetails: {
              entryName: 'partials/huge.hbs',
              observedBytes: 2_000_000,
              limitBytes: 1_048_576,
            },
          },
        ],
      },
      { status: 415 },
    );
    await renderAdminApp('/settings/theme/edit/edition');

    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Replace theme' })
      .click();

    await expect.element(settingsScreen.errorToast()).toMatchTextContent(/partials\/huge\.hbs/);
    await expect.element(settingsScreen.errorToast()).toMatchTextContent(/1\.0 MB/);
  });

  it('falls back to the generic API error for malformed archive limit details', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    fakeAdminEndpoint(
      'POST',
      '/themes/upload/',
      {
        errors: [
          {
            message: 'Zip entry exceeds maximum uncompressed size.',
            errorType: 'UnsupportedMediaTypeError',
            code: 'ENTRY_TOO_LARGE',
            errorDetails: { entryName: 'partials/huge.hbs', limitBytes: 'not-a-number' },
          },
        ],
      },
      { status: 415 },
    );
    await renderAdminApp('/settings/theme/edit/edition');

    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Replace theme' })
      .click();

    await expect
      .element(settingsScreen.errorToast())
      .toMatchTextContent('Request contains an unknown or unsupported file type.');
    await expect.element(settingsScreen.errorToast()).not.toMatchTextContent('NaN');
  });

  it('keeps the code editor open and reports blocking validation errors on save', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    fakeAdminEndpoint(
      'POST',
      '/themes/upload/',
      {
        errors: [
          {
            message: 'Theme is not compatible or contains errors.',
            details: 'Missing default.hbs',
          },
        ],
      },
      { status: 422 },
    );
    await renderAdminApp('/settings/theme/edit/edition');

    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Replace theme' })
      .click();

    const errorModal = settingsScreen.confirmationModal();
    await expect.element(errorModal).toMatchTextContent('Theme not saved');
    await expect.element(errorModal).toMatchTextContent('Missing default.hbs');
    await expect(errorModal.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await userEvent.keyboard('{Escape}');
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);
    await expect.element(settingsScreen.themeCodeEditorModal()).toBeVisible();
  });

  it('falls back to the generic API error for an empty validation payload', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    fakeAdminEndpoint('POST', '/themes/upload/', { errors: [] }, { status: 422 });
    await renderAdminApp('/settings/theme/edit/edition');

    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Replace theme' })
      .click();

    await expect.element(settingsScreen.errorToast()).toMatchTextContent(/Something went wrong/i);
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);
    await expect.element(settingsScreen.themeCodeEditorModal()).toBeVisible();
  });

  it('requires built-in themes to be saved under a valid new name', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('casper');
    await renderAdminApp('/settings/theme/edit/casper');

    const editor = await editorTextbox();
    editor.setContent('{"name":"casper","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    const inputModal = settingsScreen.themeEditorInputModal();
    await inputModal.getByLabelText('Theme name').fill('Foo Bar!');
    await inputModal.getByRole('button', { name: 'Continue' }).click();
    await expect.element(page.getByText(/Invalid theme name/i)).toBeVisible();

    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    await inputModal.getByLabelText('Theme name').fill('casper');
    await inputModal.getByRole('button', { name: 'Continue' }).click();
    await expect.element(page.getByText(/Built-in themes cannot be overwritten/i)).toBeVisible();
  });

  it('saves a built-in theme under a valid new name', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('casper');
    await fakeThemeDownload('casper-edited');
    // saving under a new name carries over the original theme's settings
    const uploadApi = fakeAdminEndpoint('POST', '/themes/upload/?copy_settings_from=casper', {
      themes: [theme({ name: 'casper-edited' })],
    });
    await renderAdminApp('/settings/theme/edit/casper');

    const editor = await editorTextbox();
    editor.setContent('{"name":"casper","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Save' }).click();
    await settingsScreen.themeEditorInputModal().getByLabelText('Theme name').fill('casper-edited');
    await settingsScreen.themeEditorInputModal().getByRole('button', { name: 'Continue' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Save theme' })
      .click();

    await expect.poll(() => uploadApi.requests.length).toBe(1);
    await expect.poll(currentRoute).toBe('/settings/theme/edit/casper-edited');
    await expect.element(settingsScreen.themeCodeEditorModal()).toMatchTextContent('casper-edited');
  });

  it.each([
    { allowlist: ['casper'], opensThemes: false },
    { allowlist: ['casper', 'edition'], opensThemes: true },
  ])('enforces theme-change limits', async ({ allowlist, opensThemes }) => {
    fakeThemeWorld();
    await renderAdminApp('/settings/theme', themeLimits(allowlist, 'Upgrade to use custom themes'));

    await settingsScreen.theme().getByRole('button', { name: 'Change theme' }).click();
    if (opensThemes) {
      await expect.element(settingsScreen.themeModal()).toBeVisible();
      await expect(settingsScreen.limitModal()).toHaveCount(0);
    } else {
      await expect
        .element(settingsScreen.limitModal())
        .toMatchTextContent(/Upgrade to use custom themes/);
      await expect(settingsScreen.themeModal()).toHaveCount(0);
    }
  });

  it('prevents direct access to the theme-change route when limited', async () => {
    fakeThemeWorld();
    await renderAdminApp(
      '/settings/design/change-theme',
      themeLimits(['casper'], 'Upgrade to use custom themes'),
    );

    await expect
      .element(settingsScreen.limitModal())
      .toMatchTextContent(/Upgrade to use custom themes/);
    await expect(settingsScreen.themeModal()).toHaveCount(0);
  });

  it('prevents direct access to the theme editor when editing is limited', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    await renderAdminApp(
      '/settings/theme/edit/edition',
      themeLimits(['casper', 'edition'], 'Upgrade to use custom themes'),
    );

    await expect
      .element(settingsScreen.limitModal())
      .toMatchTextContent(/Upgrade to use custom themes/);
    await expect(settingsScreen.themeCodeEditorModal()).toHaveCount(0);
    await expect.poll(currentRoute).toBe('/settings/theme');
  });

  it('prevents theme uploads when custom themes are limited', async () => {
    fakeThemeWorld();
    await renderAdminApp(
      '/settings/design/change-theme',
      themeLimits(['casper', 'headline', 'edition'], 'Upgrade to use more themes'),
    );

    await settingsScreen.themeModal().getByRole('button', { name: 'Upload theme' }).click();
    await expect
      .element(settingsScreen.limitModal())
      .toMatchTextContent(/Upgrade to use more themes/);
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);
  });

  it.each([
    { themeName: 'Headline', action: 'Install Headline', allowlist: ['casper', 'edition'] },
    { themeName: 'Edition', action: 'Update Edition', allowlist: ['casper', 'headline'] },
  ])(
    'checks limits before installing or updating a theme card',
    async ({ themeName, action, allowlist }) => {
      fakeThemeWorld();
      await renderAdminApp(
        '/settings/design/change-theme',
        themeLimits(allowlist, 'Upgrade to use more themes'),
      );

      const modal = settingsScreen.themeModal();
      await modal.getByRole('button', { name: new RegExp(themeName) }).click();
      await modal.getByRole('button', { name: action }).click();
      await expect
        .element(settingsScreen.limitModal())
        .toMatchTextContent(/Upgrade to use more themes/);
      await expect(settingsScreen.confirmationModal()).toHaveCount(0);
    },
  );

  it.each([
    { allowlist: ['casper', 'headline', 'taste'], canInstall: true },
    { allowlist: ['casper', 'headline', 'edition'], canInstall: false },
  ])('enforces marketplace installation limits', async ({ allowlist, canInstall }) => {
    fakeThemeWorld();
    const installApi = fakeAdminEndpoint('POST', /^\/themes\/install\/\?/, {
      themes: [theme({ name: 'taste' })],
    });
    fakeAdminEndpoint('PUT', '/themes/taste/activate/', {
      themes: [theme({ name: 'taste', active: true })],
    });
    await renderAdminApp(
      '/settings/theme/install?source=github&ref=TryGhost/Taste',
      themeLimits(allowlist, 'Upgrade to use more themes'),
    );

    if (canInstall) {
      await expect.element(settingsScreen.confirmationModal()).toMatchTextContent(/Install Theme/);
      await settingsScreen.confirmationModal().getByRole('button', { name: 'Install' }).click();
      await expect
        .element(settingsScreen.successToast())
        .toMatchTextContent(/taste is now your active theme/i);
      expect(installApi.requests).toHaveLength(1);
    } else {
      await expect
        .element(settingsScreen.limitModal())
        .toMatchTextContent(/Upgrade to use more themes/);
      expect(installApi.requests).toHaveLength(0);
    }
  });

  it('replaces a blocked marketplace installation in history', async () => {
    fakeThemeWorld();
    fakeAdminEndpoint('POST', /^\/themes\/install\/\?/, { themes: [theme({ name: 'taste' })] });
    const replaceState = vi.spyOn(window.history, 'replaceState');
    await renderAdminApp(
      '/settings/theme/install?source=github&ref=TryGhost/Taste',
      themeLimits(['casper'], 'Upgrade to use custom themes'),
    );

    await expect
      .element(settingsScreen.limitModal())
      .toMatchTextContent(/Upgrade to use custom themes/);
    await expect.poll(currentRoute).toBe('/settings/theme');

    expect(
      replaceState.mock.calls.some(([, , url]) => String(url).endsWith('#/settings/theme')),
    ).toBe(true);
    replaceState.mockRestore();
  });

  it('keeps a built-in theme activatable after its marketplace installation fails', async () => {
    fakeThemeWorld();
    const installApi = fakeAdminEndpoint(
      'POST',
      /^\/themes\/install\/\?/,
      {
        errors: [
          { message: "Please rename your zip, it's not allowed to override the default theme." },
        ],
      },
      { status: 422 },
    );
    await renderAdminApp('/settings/theme/install?source=github&ref=TryGhost/Casper');

    const confirmModal = settingsScreen.confirmationModal();
    await expect.element(confirmModal).toMatchTextContent(/overwrite your existing version/i);
    await confirmModal.getByRole('button', { name: 'Install' }).click();
    await expect.element(settingsScreen.errorToast()).toMatchTextContent(/override the default/i);
    expect(installApi.requests).toHaveLength(1);
    await confirmModal.getByRole('button', { name: 'Cancel' }).click();
    await expect(settingsScreen.confirmationModal()).toHaveCount(0);

    const modal = settingsScreen.themeModal();
    await modal.getByRole('button', { name: /Casper/ }).click();
    await modal.getByRole('button', { name: 'Activate Casper' }).click();
    await expect
      .element(settingsScreen.confirmationModal())
      .toMatchTextContent(/Do you want to activate Casper/);
  });

  it('confirms before discarding editor changes', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    await renderAdminApp('/settings/theme/edit/edition');

    const editor = await editorTextbox();
    editor.setContent('{"name":"edition","version":"1.0.0"}\n');
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Close' }).click();
    await expect
      .element(settingsScreen.themeEditorConfirmModal())
      .toMatchTextContent(/unsaved theme changes/i);
    await userEvent.keyboard('{Escape}');
    await expect(settingsScreen.themeEditorConfirmModal()).toHaveCount(0);
    await expect.element(settingsScreen.themeCodeEditorModal()).toBeVisible();
    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Close' }).click();
    await settingsScreen
      .themeEditorConfirmModal()
      .getByRole('button', { name: 'Discard changes' })
      .click();
    await expect(settingsScreen.themeCodeEditorModal()).toHaveCount(0);
  });

  it.each([
    { from: 'theme', destination: '/settings/theme' },
    { from: 'staff/owner-transfer', destination: '/settings/design/change-theme' },
  ])('only honours allowlisted editor return routes', async ({ from, destination }) => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    await renderAdminApp(`/settings/theme/edit/edition?from=${from}`);

    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Close' }).click();
    await expect.poll(currentRoute).toBe(destination);
  });

  it('opens the code editor from the active theme overflow menu and returns to settings on close', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    await renderAdminApp('/settings');

    await settingsScreen.theme().getByRole('button', { name: 'Menu' }).click();
    await settingsScreen.menuItem('Edit code').click();

    await expect.element(settingsScreen.themeCodeEditorModal()).toBeVisible();
    await expect.poll(currentRoute).toContain('/settings/theme/edit/edition');

    await settingsScreen.themeCodeEditorModal().getByRole('button', { name: 'Close' }).click();
    await expect.poll(currentRoute).toBe('/settings');
    await expect(settingsScreen.themeCodeEditorModal()).toHaveCount(0);
    await expect.element(settingsScreen.theme()).toBeVisible();
  });

  it('redirects invalid editor theme names', async () => {
    fakeThemeWorld();
    await renderAdminApp('/settings/theme/edit/%2Fedition');

    await expect.poll(currentRoute).toBe('/settings/theme');
    await expect(settingsScreen.themeCodeEditorModal()).toHaveCount(0);
  });

  it('shows a controlled message for non-editable files', async () => {
    fakeThemeWorld();
    await fakeThemeDownload('edition');
    await renderAdminApp('/settings/theme/edit/edition');

    const modal = settingsScreen.themeCodeEditorModal();
    await modal.getByRole('button', { name: '.DS_Store' }).click();
    await expect.element(modal).toMatchTextContent(/cannot be edited in the browser/i);
    await expect(modal.getByRole('textbox')).toHaveCount(0);
  });
});
