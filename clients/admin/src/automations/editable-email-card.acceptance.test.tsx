import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  fakeAdminEndpoint,
  renderAdminApp,
  servePreviewRenderer,
  settingsResponse,
  unsavedChangesGuarded,
  watchNewTabs,
} from '@test-utils/acceptance';
import type { AutomationDetail } from '@tryghost/admin-x-framework/api/automations';
import {
  detail,
  flags,
  setup,
  history,
  respond,
  open,
  select,
  close,
} from './run-history.test-utils';
import {
  editEmailSubject,
  emailEditor,
  emailEditorBody,
  fakeEmailEditorData,
  minimizeEmailEditor,
} from './email-editor.test-utils';
import { openAutomationSidebar } from './run-list.test-utils';

const lexical = (text: string) =>
  JSON.stringify({
    root: {
      type: 'root',
      version: 1,
      direction: null,
      format: '',
      indent: 0,
      children: [
        {
          type: 'paragraph',
          version: 1,
          direction: null,
          format: '',
          indent: 0,
          children: [
            {
              type: 'extended-text',
              version: 1,
              detail: 0,
              format: 0,
              mode: 'normal',
              style: '',
              text,
            },
          ],
        },
      ],
    },
  });
const workflow = (): AutomationDetail => ({
  ...detail('first'),
  actions: [
    {
      id: 'first-email',
      type: 'send_email',
      data: {
        email_subject: 'Welcome',
        email_lexical: lexical('Thanks for joining.'),
        email_design_setting_id: 'design',
      },
    },
    { id: 'wait', type: 'wait', data: { wait_hours: 24 } },
    {
      id: 'second-email',
      type: 'send_email',
      data: { email_subject: '', email_lexical: '', email_design_setting_id: 'design' },
    },
  ],
  edges: [
    { source_action_id: 'first-email', target_action_id: 'wait' },
    { source_action_id: 'wait', target_action_id: 'second-email' },
  ],
});
const emailCards = () =>
  page
    .getByRole('region', { name: 'Editing canvas' })
    .getByRole('article', { name: /^Send email/ });
const preview = (card: ReturnType<typeof emailCards>) =>
  card.getByRole('region', { name: 'Email message preview' });
const serve = ({
  beforeSave,
}: {
  beforeSave?: () => void | Response | Promise<void>;
} = {}) => {
  setup();
  fakeEmailEditorData();
  const data = workflow();
  fakeAdminEndpoint('GET', '/automations/first/', { automations: [data] });
  return fakeAdminEndpoint('PUT', '/automations/first/', async ({ body }) => {
    const response = await beforeSave?.();
    return (
      response ?? {
        automations: [
          { ...data, ...(body as { automations: Partial<AutomationDetail>[] }).automations[0] },
        ],
      }
    );
  });
};

describe('Editable email cards', () => {
  it('preserves a body edit made while saving with the email editor open', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const save = serve({ beforeSave: () => held });
    await renderAdminApp('/automations/first', flags);
    await emailCards().first().getByRole('button', { name: 'Edit email content' }).click();
    const body = emailEditorBody();
    const saveButton = page.getByRole('button', { name: 'Save', exact: true });
    const savedBody = (index: number) => {
      const { automations } = save.requests[index].body as { automations: AutomationDetail[] };
      const email = automations[0].actions[0];
      return email.type === 'send_email' ? email.data.email_lexical : undefined;
    };

    await body.fill('First version');
    try {
      await saveButton.click();
      await expect.poll(() => save.requests.length).toBe(1);
      expect(savedBody(0)).toContain('First version');
      await body.fill('Second version');
    } finally {
      release();
    }

    await expect.element(saveButton).toBeEnabled();
    await expect.poll(unsavedChangesGuarded).toBe(true);
    await saveButton.click();
    await expect.poll(() => save.requests.length).toBe(2);
    expect(savedBody(1)).toContain('Second version');
    await expect.element(saveButton).toBeDisabled();
  });

  it('can insert a divider using the add-card button on a narrow screen', async () => {
    serve();
    await page.viewport(390, 844);
    try {
      await renderAdminApp('/automations/first', flags);
      await emailCards().first().getByRole('button', { name: 'Edit email content' }).click();
      await emailEditorBody().fill('');
      await emailEditorBody().click();
      const add = emailEditor().getByRole('button', { name: 'Add a card' });
      await expect.element(add).toBeVisible();
      await expect.poll(() => add.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(0);
      await add.click();
      await page.getByRole('menuitem', { name: 'Divider', exact: true }).click();
      await expect.element(emailEditor().getByRole('separator')).toBeVisible();
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it('retries a failed save without closing or losing the email draft', async () => {
    let fail = true;
    const save = serve({
      beforeSave: () =>
        fail
          ? new Response(
              JSON.stringify({ errors: [{ message: 'Unavailable', type: 'InternalServerError' }] }),
              { status: 500, headers: { 'Content-Type': 'application/json' } },
            )
          : undefined,
    });
    await renderAdminApp('/automations/first', flags);
    await emailCards().first().getByRole('button', { name: 'Edit email content' }).click();
    await emailEditorBody().fill('Keep this draft');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.element(page.getByRole('button', { name: 'Retry', exact: true })).toBeEnabled();
    await expect.element(emailEditorBody()).toMatchTextContent('Keep this draft');
    await expect.poll(unsavedChangesGuarded).toBe(true);
    fail = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.element(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await expect.element(emailEditorBody()).toMatchTextContent('Keep this draft');
    expect(save.requests).toHaveLength(2);
    expect(save.requests[1].body).toEqual(save.requests[0].body);
    await expect.poll(unsavedChangesGuarded).toBe(false);
  });

  it('keeps opening and undoing body edits clean', async () => {
    serve();
    await renderAdminApp('/automations/first', flags);
    await emailCards().first().getByRole('button', { name: 'Edit email content' }).click();
    await expect.element(emailEditorBody()).toMatchTextContent('Thanks for joining.');
    await expect.element(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await emailEditorBody().click();
    await userEvent.keyboard('{End} extra');
    await expect.element(emailEditorBody()).toMatchTextContent('Thanks for joining. extra');
    await expect.element(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
    await userEvent.keyboard('{ControlOrMeta>}z{/ControlOrMeta}');
    await expect.element(emailEditorBody()).toMatchTextContent('Thanks for joining.');
    await expect.element(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await expect.poll(unsavedChangesGuarded).toBe(false);
  });

  it("previews the email in the existing frame, sized to the email's height, with no preview flags", async () => {
    serve();
    const email = `<!doctype html><html><body>${'<p>A paragraph of the email.</p>'.repeat(60)}</body></html>`;
    fakeAdminEndpoint('POST', '/automations/first/email_preview', {
      automation_email_previews: [{ html: email, plaintext: 'A paragraph.', subject: 'Welcome' }],
    });
    // Automations need their own flag; no preview flag is set
    await renderAdminApp('/automations/first', flags);
    await emailCards().first().getByRole('button', { name: 'Edit email content' }).click();
    await page.getByTestId('email-mode-preview').click();

    const previewFrame = page.getByTestId('email-preview-iframe');
    await expect.element(previewFrame).toBeVisible();
    // The email is in the existing frame
    const iframe = previewFrame.element() as HTMLIFrameElement;
    await expect
      .poll(() => iframe.contentDocument?.body.textContent)
      .toContain('A paragraph of the email.');
    await expect.poll(() => iframe.clientHeight).toBeGreaterThan(600);
  });

  it("previews the email in a sandboxed frame on the renderer's origin, sized to the email's height", async () => {
    serve();
    const email = `<!doctype html><html><body>
      <a href="https://example.com/post/">Read the post</a>
      ${'<p>A paragraph of the email.</p>'.repeat(60)}
    </body></html>`;
    fakeAdminEndpoint('POST', '/automations/first/email_preview', {
      automation_email_previews: [{ html: email, plaintext: 'A paragraph.', subject: 'Welcome' }],
    });
    const openedTabs = await watchNewTabs('https://example.com');
    await renderAdminApp('/automations/first', {
      ...flags,
      labs: { ...flags.labs, isolatedPreviews: true },
      config: await servePreviewRenderer(),
    });
    await emailCards().first().getByRole('button', { name: 'Edit email content' }).click();
    await page.getByTestId('email-mode-preview').click();

    const previewFrame = page.getByTitle('Email preview');
    await expect.element(previewFrame).toBeVisible();
    await expect(page.getByTestId('email-preview-loading')).toHaveCount(0);
    const iframe = previewFrame.element() as HTMLIFrameElement;
    // On another origin, so its document isn't available here
    expect(iframe.contentDocument).toBeNull();
    await expect.poll(() => iframe.clientHeight).toBeGreaterThan(600);

    // A link opens in a new tab, as from an email
    await page.frameLocator(previewFrame).getByRole('link', { name: 'Read the post' }).click();
    await expect.poll(openedTabs).toEqual(['https://example.com/post/']);
  });

  it('keeps email cards editable when run analytics is absent', async () => {
    serve();
    await renderAdminApp('/automations/first', { labs: { automations: true } });
    await expect(emailCards()).toHaveCount(2);
    await expect.element(preview(emailCards().first())).toMatchTextContent('Welcome');
  });

  it('uses the three-dot menu instead of right-click actions', async () => {
    const save = serve();
    await renderAdminApp('/automations/first', flags);
    await emailCards()
      .nth(0)
      .getByRole('heading', { name: 'Send email' })
      .click({ button: 'right' });
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument();
    await emailCards().nth(0).getByRole('button', { name: 'Email actions' }).click();
    await expect.element(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
    await expect
      .element(page.getByRole('menuitem', { name: 'Edit settings' }))
      .not.toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    // Let the menu finish unmounting and restoring focus before the next app mounts.
    await expect
      .poll(() => document.querySelector('[data-slot="dropdown-menu-content"]'))
      .toBeNull();
    await emailCards().nth(0).getByRole('button', { name: 'Edit email content' }).click();
    await expect.element(emailEditor()).toBeVisible();
    expect(save.requests).toHaveLength(0);
  });

  it('keeps separate email drafts and saves through the existing automation Save action', async () => {
    const save = serve();
    await renderAdminApp('/automations/first', flags);
    await editEmailSubject(emailCards().nth(0), 'Updated welcome');
    await editEmailSubject(emailCards().nth(1), 'Follow up');
    await expect.element(preview(emailCards().nth(0))).toMatchTextContent('Updated welcome');
    await expect.element(preview(emailCards().nth(1))).toMatchTextContent('Follow up');
    expect(save.requests).toHaveLength(0);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => save.requests.length).toBe(1);
    const saved = (save.requests[0].body as { automations: AutomationDetail[] }).automations[0];
    expect(saved.actions[0].data).toMatchObject({
      email_subject: 'Updated welcome',
      email_lexical: lexical('Thanks for joining.'),
    });
    expect(saved.actions[2].data).toMatchObject({ email_subject: 'Follow up', email_lexical: '' });
  });

  it('keeps empty fields visible without prefilling content, and preserves the draft through history', async () => {
    const save = serve();
    respond(history('a'));
    await renderAdminApp('/automations/first', flags);
    await expect.element(preview(emailCards().nth(1))).toMatchTextContent('SubjectMessage');
    await editEmailSubject(emailCards().nth(0), 'Draft before history');
    await open();
    await select();
    await close();
    await expect.element(preview(emailCards().nth(0))).toMatchTextContent('Draft before history');
    await editEmailSubject(emailCards().nth(0), '');
    await expect.element(preview(emailCards().nth(0))).toMatchTextContent('Subject');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => save.requests.length).toBe(1);
    const saved = (save.requests[0].body as { automations: AutomationDetail[] }).automations[0];
    expect(saved.actions[0].data).toMatchObject({ email_subject: '' });
    expect(saved.actions[2].data).toMatchObject({ email_subject: '', email_lexical: '' });
  });

  it('contains long body text in the card preview and updates it after clearing the body', async () => {
    const save = serve();
    fakeAdminEndpoint('GET', '/automated_emails/', { automated_emails: [] });
    fakeAdminEndpoint('GET', '/newsletters/?filter=status%3Aactive&limit=1', { newsletters: [] });
    fakeAdminEndpoint('GET', '/offers/', { offers: [] });
    fakeAdminEndpoint(
      'GET',
      '/posts/?filter=status%3Apublished&fields=id%2Curl%2Ctitle%2Cvisibility%2Cpublished_at&order=published_at+desc&limit=5',
      { posts: [] },
    );
    await renderAdminApp('/automations/first', flags);
    await emailCards().nth(0).getByRole('button', { name: 'Edit email content' }).click();
    await expect.element(emailEditor()).toBeVisible();
    await expect.element(emailEditorBody()).toMatchTextContent('Thanks for joining.');
    const longWord = 'rwqaetsgrdxrweatszrdrqaewstzdrxwtaegsdxtweagdsaffdsafasdfsadfasd';
    await emailEditorBody().fill(longWord);
    await minimizeEmailEditor();
    const card = emailCards().first();
    const message = preview(card);
    await expect.element(message).toMatchTextContent(longWord);
    await expect
      .poll(
        () =>
          message.element().getBoundingClientRect().right -
          card.element().getBoundingClientRect().right,
      )
      .toBeLessThanOrEqual(0);
    await emailCards().nth(0).getByRole('button', { name: 'Edit email content' }).click();
    await expect.element(emailEditor()).toBeVisible();
    await emailEditorBody().fill('');
    await minimizeEmailEditor();
    await expect.element(preview(emailCards().nth(0))).toMatchTextContent('WelcomeMessage');
    expect(save.requests).toHaveLength(0);
  });

  it('can pick a callout emoji in the automation email modal', async () => {
    serve();
    await renderAdminApp('/automations/first', flags);
    await emailCards().nth(0).getByRole('button', { name: 'Edit email content' }).click();
    const dialog = emailEditor();
    await emailEditorBody().fill('');
    await emailEditorBody().click();
    await userEvent.keyboard('/callout');
    await expect
      .element(page.getByRole('menuitem', { name: 'Callout', exact: true }))
      .toBeVisible();
    await userEvent.keyboard('{Enter}');
    await dialog.getByRole('button', { name: '💡', exact: true }).click();
    await page.getByRole('searchbox').fill('taco');
    await page.getByRole('button', { name: '🌮', exact: true }).click();
    await expect.element(dialog.getByRole('button', { name: '🌮', exact: true })).toBeVisible();
  });

  it.each([false, true])(
    'shows Unsplash in the content editor slash menu only when Unsplash enabled is %s',
    async (enabled) => {
      serve();
      fakeAdminEndpoint('GET', '/automated_emails/', { automated_emails: [] });
      fakeAdminEndpoint('GET', '/newsletters/?filter=status%3Aactive&limit=1', { newsletters: [] });
      fakeAdminEndpoint('GET', '/offers/', { offers: [] });
      fakeAdminEndpoint(
        'GET',
        '/posts/?filter=status%3Apublished&fields=id%2Curl%2Ctitle%2Cvisibility%2Cpublished_at&order=published_at+desc&limit=5',
        { posts: [] },
      );
      await renderAdminApp('/automations/first', {
        ...flags,
        boot: {
          browseSettings: { response: settingsResponse({ settings: { unsplash: enabled } }) },
        },
      });
      await emailCards().nth(0).getByRole('button', { name: 'Edit email content' }).click();
      await emailEditorBody().fill('');
      await emailEditorBody().click();
      await userEvent.keyboard('/');
      await expect
        .element(page.getByRole('menuitem', { name: 'Image', exact: true }))
        .toBeVisible();

      const unsplash = page.getByRole('menuitem', { name: 'Unsplash', exact: true });
      if (enabled) {
        await expect.element(unsplash).toBeVisible();
      } else {
        await expect(unsplash).toHaveCount(0);
      }
    },
  );

  it('retains publish validation and spaces following steps below a taller email card', async () => {
    serve();
    // Keep this three-card fixture visible without scrolling the transformed canvas DOM.
    await page.viewport(1280, 1600);
    try {
      await renderAdminApp('/automations/first', flags);
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect
        .element(emailCards().nth(1).getByText('Add a subject and message'))
        .toBeVisible();
      await editEmailSubject(emailCards().nth(1), 'A subject');
      await expect.element(emailCards().nth(1).getByText('Add a message')).toBeVisible();
      const wait = page.getByRole('article', { name: 'Wait: 1 day' });
      await expect
        .poll(
          () =>
            wait.element().getBoundingClientRect().top -
            emailCards().nth(0).element().getBoundingClientRect().bottom,
        )
        .toBeGreaterThan(80);
      const firstRect = emailCards().nth(0).element().getBoundingClientRect();
      const waitRect = wait.element().getBoundingClientRect();
      expect(
        Math.abs(firstRect.left + firstRect.width / 2 - waitRect.left - waitRect.width / 2),
      ).toBeLessThan(2);
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it('defers a new empty email warning until another step is used or publishing is attempted', async () => {
    serve();
    const data = workflow();
    fakeAdminEndpoint('GET', '/automations/first/', {
      automations: [{ ...data, actions: [data.actions[0]], edges: [] }],
    });
    await page.viewport(1280, 1600);
    try {
      await renderAdminApp('/automations/first', flags);
      const addEmail = async () => {
        await page.getByRole('button', { name: 'Add step', exact: true }).click();
        await page.getByRole('button', { name: 'Email Send an email', exact: true }).click();
      };
      await addEmail();
      const newCard = emailCards().nth(1);
      const warning = newCard.getByRole('alert');
      await expect(warning).toHaveCount(0);
      await editEmailSubject(newCard, 'New subject');
      await expect(warning).toHaveCount(0);
      await emailCards().nth(0).getByRole('heading', { name: 'Send email' }).click();
      await expect.element(warning).toBeVisible();

      await addEmail();
      const nextWarning = emailCards().nth(2).getByRole('alert');
      await expect(nextWarning).toHaveCount(0);
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect.element(nextWarning).toBeVisible();
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it('clears the canvas around the editor and brings it back on close', async () => {
    serve();
    await page.viewport(1600, 900);
    try {
      await renderAdminApp('/automations/first', flags);
      await openAutomationSidebar();
      const sidebarToggle = page.getByRole('button', {
        name: /^(Show|Hide) automation sidebar$/,
      });
      const edit = () => emailCards().nth(0).getByRole('button', { name: 'Edit email content' });
      const card = emailCards().first().element();
      const canvas = page.getByRole('region', { name: 'Editing canvas' }).element();

      await edit().click();
      await expect.element(emailEditor()).toBeVisible();
      await expect.element(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
      expect(getComputedStyle(card).visibility).toBe('hidden');
      expect(canvas.closest('[inert]')).not.toBeNull();
      await userEvent.keyboard('{Escape}');
      await expect(emailEditor()).toHaveCount(0);
      await expect.element(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
      expect(getComputedStyle(card).visibility).toBe('visible');
      expect(canvas.closest('[inert]')).toBeNull();

      // A click on the canvas around the panel minimizes it too.
      await edit().click();
      await expect.element(emailEditor()).toBeVisible();
      await emailEditor().click({ position: { x: 8, y: 8 } });
      await expect(emailEditor()).toHaveCount(0);
    } finally {
      await page.viewport(1280, 800);
    }
  });
});
