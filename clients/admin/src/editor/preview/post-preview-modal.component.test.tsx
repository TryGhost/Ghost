import { useState } from 'react';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { page } from 'vitest/browser';

import {
  browseResponse,
  configResponse,
  currentUserResponse,
  fakeAdminEndpoint,
  fakeFrameOrigin,
  fakeNewsletters,
  fakePrivateSiteGrant,
  fakeTiers,
  newsletter,
  privateSiteBoot,
  renderInApp,
  settingsResponse,
  siteResponse,
  staffRole,
  tier,
  type Newsletter,
  type Tier,
} from '@test-utils/acceptance';
import { composeLabsBootOverrides, installBootOverrides } from '@test-utils/acceptance/boot';
import { postPreviewNewslettersError } from '@tryghost/test-data/selectors/editor';
import type { PublishFlowPost } from '@/editor/publish/flow-post';
import { PostPreviewModal } from '@/editor/preview/post-preview-modal';
import { previewScreen } from '@/editor/preview/preview.screen';

const POST_ID = 'abc123';
const PREVIEW_URL = 'http://localhost:2368/p/post-uuid/';
const CURRENT_USER_EMAIL = String(currentUserResponse().users[0].email);

async function previewViewport(width: number, height: number) {
  const initialViewport = { width: window.innerWidth, height: window.innerHeight };
  onTestFinished(async () => {
    await page.viewport(initialViewport.width, initialViewport.height);
  });
  await page.viewport(width, height);
}

interface RenderOptions {
  isPost?: boolean;
  post?: PublishFlowPost;
  newsletterSlug?: string;
  fallbackNewsletterSlug?: string;
  previewUrl?: string;
  onBeforeOpen?: () => Promise<void>;
  onOpenChange?: (open: boolean) => void;
  onPublish?: () => void;
}

async function renderPreviewModal({
  isPost = true,
  post,
  newsletterSlug,
  fallbackNewsletterSlug,
  previewUrl = PREVIEW_URL,
  onBeforeOpen,
  onOpenChange = () => {},
  onPublish,
}: RenderOptions = {}) {
  return await renderInApp(
    <PostPreviewModal
      fallbackNewsletterSlug={fallbackNewsletterSlug}
      isPost={isPost}
      newsletterSlug={newsletterSlug}
      post={post}
      postId={POST_ID}
      previewUrl={previewUrl}
      open
      onBeforeOpen={onBeforeOpen}
      onOpenChange={onOpenChange}
      onPublish={onPublish}
    />,
  );
}

/** A caller that only saves a dirty post: the prop appears on the render that opens the modal. */
function DirtyGatedPreview({ onBeforeOpen }: { onBeforeOpen: () => Promise<void> }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open preview
      </button>
      <PostPreviewModal
        open={open}
        postId={POST_ID}
        previewUrl={PREVIEW_URL}
        onBeforeOpen={open ? onBeforeOpen : undefined}
        onOpenChange={setOpen}
      />
    </>
  );
}

/**
 * Records every iframe carrying a src that enters or leaves the page, so a
 * preview frame mounted and swapped out between paints is still caught.
 */
function trackPreviewFrames() {
  const seen: string[] = [];

  const recordNodes = (nodes: NodeList) => {
    for (const node of nodes) {
      if (!(node instanceof HTMLElement)) {
        continue;
      }
      const frames =
        node instanceof HTMLIFrameElement ? [node] : [...node.querySelectorAll('iframe')];
      for (const frame of frames) {
        const src = frame.getAttribute('src');
        if (src) {
          seen.push(src);
        }
      }
    }
  };

  const record = (records: MutationRecord[]) => {
    for (const mutation of records) {
      recordNodes(mutation.addedNodes);
      recordNodes(mutation.removedNodes);
    }
  };

  const observer = new MutationObserver(record);
  observer.observe(document.body, { childList: true, subtree: true });

  return {
    stop() {
      record(observer.takeRecords());
      observer.disconnect();
      return seen;
    },
  };
}

function fakePreviewWorld({
  tiers = [],
  newsletters = [newsletter({ name: 'Weekly digest', slug: 'weekly-digest' })],
}: { tiers?: Tier[]; newsletters?: Newsletter[] } = {}) {
  fakeTiers(tiers);
  fakeNewsletters(newsletters);
}

function fakeEmailPreview(subject = 'Hello subject') {
  return fakeAdminEndpoint('GET', new RegExp(`^/email_previews/posts/${POST_ID}/`), {
    email_previews: [
      {
        html: '<html><head></head><body>Hello from the email</body></html>',
        plaintext: 'Hello from the email',
        subject,
      },
    ],
  });
}

function configWithMailgun() {
  const response = configResponse();
  response.config.mailgunIsConfigured = true;
  return response;
}

function fakeTestEmailSend() {
  return fakeAdminEndpoint('POST', new RegExp(`^/email_previews/posts/${POST_ID}/`), null, {
    status: 204,
  });
}

describe('Post preview modal', () => {
  it('previews the post in the browser as a free member', async () => {
    fakePreviewWorld();
    await renderPreviewModal();

    await expect.element(previewScreen.modal()).toBeVisible();
    await expect
      .element(previewScreen.browserFrame())
      .toHaveAttribute('src', `${PREVIEW_URL}?member_status=free`);
  });

  it('waits for the caller to save the post before previewing it', async () => {
    fakePreviewWorld();
    let releaseSave = () => {};
    const onBeforeOpen = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseSave = resolve;
        }),
    );
    const frames = trackPreviewFrames();
    await renderPreviewModal({ onBeforeOpen });

    await expect.element(previewScreen.modal()).toBeVisible();
    await expect.poll(() => onBeforeOpen.mock.calls.length).toBe(1);
    await expect.element(previewScreen.shareButton()).toBeDisabled();
    await expect(previewScreen.openInNewTabLink()).toHaveCount(0);
    expect(frames.stop()).toEqual([]);
    const status = previewScreen.preparingStatus().element();
    const bounds = status.getBoundingClientRect();
    const canvas = status.parentElement!.getBoundingClientRect();
    expect((bounds.top + bounds.bottom) / 2).toBeCloseTo((canvas.top + canvas.bottom) / 2, 0);
    expect((bounds.left + bounds.right) / 2).toBeCloseTo((canvas.left + canvas.right) / 2, 0);

    releaseSave();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    await expect.element(previewScreen.shareButton()).toBeEnabled();
    await previewScreen.shareButton().click();
    await expect.element(previewScreen.openInNewTabLink()).toBeVisible();
  });

  it('saves first when the caller only passes a save on the opening render', async () => {
    fakePreviewWorld();
    let releaseSave = () => {};
    const onBeforeOpen = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseSave = resolve;
        }),
    );
    await renderInApp(<DirtyGatedPreview onBeforeOpen={onBeforeOpen} />);

    const frames = trackPreviewFrames();
    await page.getByRole('button', { name: 'Open preview' }).click();

    await expect.element(previewScreen.modal()).toBeVisible();
    await expect.poll(() => onBeforeOpen.mock.calls.length).toBe(1);
    expect(frames.stop()).toEqual([]);

    releaseSave();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
  });

  it('offers a retry when the save before previewing fails', async () => {
    fakePreviewWorld();
    let saveFails = true;
    const onBeforeOpen = vi.fn(() =>
      saveFails ? Promise.reject(new Error('Save failed')) : Promise.resolve(),
    );
    await renderPreviewModal({ onBeforeOpen });

    await expect.element(previewScreen.saveFailed()).toBeVisible();
    await expect(previewScreen.browserFrame()).toHaveCount(0);
    await expect.element(previewScreen.shareButton()).toBeDisabled();
    await expect(previewScreen.openInNewTabLink()).toHaveCount(0);
    expect(onBeforeOpen).toHaveBeenCalledTimes(1);

    saveFails = false;
    await previewScreen.retryButton().click();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    expect(onBeforeOpen).toHaveBeenCalledTimes(2);
  });

  it('offers a retry when saving throws synchronously', async () => {
    fakePreviewWorld();
    const onBeforeOpen = vi.fn(() => {
      throw new Error('Save failed');
    });

    await renderPreviewModal({ onBeforeOpen });

    await expect.element(previewScreen.saveFailed()).toBeVisible();
    await expect(previewScreen.browserFrame()).toHaveCount(0);
    expect(onBeforeOpen).toHaveBeenCalledTimes(1);
  });

  it('closes the preview', async () => {
    fakePreviewWorld();
    const onOpenChange = vi.fn();
    await renderPreviewModal({ onOpenChange });

    await previewScreen.closeButton().click();

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes the preview on an Escape pressed inside a same-origin site frame', async () => {
    fakePreviewWorld();
    await fakeFrameOrigin(window.location.origin, '<p>Post preview</p>');
    const onOpenChange = vi.fn();
    await renderPreviewModal({
      onOpenChange,
      previewUrl: `${window.location.origin}/p/post-uuid/`,
    });

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    const frame = previewScreen.browserFrame().element() as HTMLIFrameElement;
    // The frame's listener attaches on load, which this test cannot observe directly.
    await expect
      .poll(() => {
        frame.contentDocument?.body?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        return onOpenChange.mock.calls;
      })
      .toContainEqual([false]);
  });

  it('leaves the Web preview cleanly after its frame has followed a link to another site', async () => {
    fakePreviewWorld();
    fakeEmailPreview();
    await fakeFrameOrigin(window.location.origin, '<p>Post preview</p>');
    await fakeFrameOrigin('http://elsewhere.test', '<p>Another site</p>');
    const onOpenChange = vi.fn();
    await renderPreviewModal({
      onOpenChange,
      previewUrl: `${window.location.origin}/p/post-uuid/`,
    });

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    const frame = previewScreen.browserFrame().element() as HTMLIFrameElement;
    await expect
      .poll(() => {
        frame.contentDocument?.body?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        return onOpenChange.mock.calls;
      })
      .toContainEqual([false]);
    const leftSite = new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
    });
    frame.contentWindow?.location.assign('http://elsewhere.test/');
    await leftSite;

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.emailFrame()).toBeVisible();
  });

  it('previews a private site through /private/ with a grant, and at its own address once open', async () => {
    const siteUrl = String(siteResponse().site.url);
    const siteOrigin = new URL(siteUrl).origin;
    installBootOverrides(composeLabsBootOverrides({ isolatedPreviews: true }, privateSiteBoot()));
    fakePrivateSiteGrant('grant-1');
    fakePreviewWorld();
    await fakeFrameOrigin(
      siteOrigin,
      `<script>parent.postMessage({ previewLoaded: location.href }, '*');</script>`,
    );
    const loaded: string[] = [];
    const onMessage = (event: MessageEvent<{ previewLoaded?: string } | null>) => {
      if (event.origin === siteOrigin && event.data?.previewLoaded) {
        loaded.push(event.data.previewLoaded);
      }
    };
    window.addEventListener('message', onMessage);
    onTestFinished(() => window.removeEventListener('message', onMessage));
    await renderPreviewModal({ previewUrl: `${siteUrl}p/post-uuid/` });

    await expect.poll(() => loaded).toHaveLength(1);
    const first = new URL(loaded[0]);
    expect(first.origin + first.pathname).toBe(`${siteUrl}private/`);
    expect(first.searchParams.get('grant')).toBe('grant-1');
    expect(first.searchParams.get('r')).toBe('/p/post-uuid/?member_status=free');

    await previewScreen.previewAs('Public visitor');

    await expect
      .element(previewScreen.browserFrame())
      .toHaveAttribute('src', `${siteUrl}p/post-uuid/?member_status=anonymous`);
  });

  it('keeps previewing the post on a private site after switching to mobile', async () => {
    await previewViewport(1183, 844);
    const siteUrl = String(siteResponse().site.url);
    const siteOrigin = new URL(siteUrl).origin;
    installBootOverrides(composeLabsBootOverrides({ isolatedPreviews: true }, privateSiteBoot()));
    const grants = fakePrivateSiteGrant('grant-1');
    fakePreviewWorld();
    await fakeFrameOrigin(
      siteOrigin,
      `<script>parent.postMessage({ previewLoaded: location.href }, '*');</script>`,
    );
    const loaded: string[] = [];
    const onMessage = (event: MessageEvent<{ previewLoaded?: string } | null>) => {
      if (event.origin === siteOrigin && event.data?.previewLoaded) {
        loaded.push(event.data.previewLoaded);
      }
    };
    window.addEventListener('message', onMessage);
    onTestFinished(() => window.removeEventListener('message', onMessage));
    await renderPreviewModal({ previewUrl: `${siteUrl}p/post-uuid/` });
    await expect.poll(() => loaded).toHaveLength(1);
    expect(new URL(loaded[0]).pathname).toBe('/private/');

    await previewScreen.mobileToggle().click();

    // The new frame opens the post with the session the first one started
    await expect.poll(() => loaded).toHaveLength(2);
    expect(loaded[1]).toBe(`${siteUrl}p/post-uuid/?member_status=free`);
    expect(grants.requests).toHaveLength(1);
  });

  it('previews as a public visitor', async () => {
    fakePreviewWorld();
    await renderPreviewModal();

    await previewScreen.previewAs('Public visitor');

    await expect
      .element(previewScreen.browserFrame())
      .toHaveAttribute('src', `${PREVIEW_URL}?member_status=anonymous`);
  });

  it('previews as a member of a specific tier', async () => {
    fakePreviewWorld({ tiers: [tier({ name: 'Gold', slug: 'gold' })] });
    await renderPreviewModal();

    await previewScreen.previewAs('Specific tier');

    await expect.element(previewScreen.tierSelect()).toMatchTextContent('Gold');
    await expect
      .element(previewScreen.browserFrame())
      .toHaveAttribute('src', `${PREVIEW_URL}?member_status=paid&member_tier=gold`);
  });

  it('offers no tier audience without tiers', async () => {
    fakePreviewWorld();
    await renderPreviewModal();

    await previewScreen.segmentSelect().click();

    await expect.element(previewScreen.option('Paid member')).toBeVisible();
    await expect(previewScreen.option('Specific tier')).toHaveCount(0);
  });

  it.each([1183, 1440])(
    'centers the view controls and fills the desktop viewport at %ipx',
    async (width) => {
      await previewViewport(width, 900);
      fakePreviewWorld();
      await renderPreviewModal({ onPublish: () => {} });
      await expect.element(previewScreen.browserFrame()).toBeVisible();

      const modal = previewScreen.modal().element().getBoundingClientRect();
      const frame = previewScreen.browserFrame().element().getBoundingClientRect();
      const controls = previewScreen
        .segmentSelect()
        .element()
        .parentElement!.getBoundingClientRect();
      const title = page
        .getByRole('heading', { name: 'Preview', exact: true })
        .element()
        .getBoundingClientRect();
      const close = previewScreen.closeButton().element().getBoundingClientRect();
      expect((controls.top + controls.bottom) / 2).toBeCloseTo((title.top + title.bottom) / 2, 0);
      expect((controls.top + controls.bottom) / 2).toBeCloseTo((close.top + close.bottom) / 2, 0);
      expect(frame.left).toBeCloseTo(modal.left, 0);
      expect(frame.right).toBeCloseTo(modal.right, 0);
      expect(frame.bottom).toBeCloseTo(modal.bottom, 0);
      expect((controls.left + controls.right) / 2).toBeCloseTo((modal.left + modal.right) / 2, 0);
    },
  );

  it('keeps format and actions on one row and hides secondary controls on phones', async () => {
    await previewViewport(390, 844);
    fakePreviewWorld();
    fakeEmailPreview();
    await renderPreviewModal({ onPublish: () => {} });

    await expect.element(previewScreen.webTab()).toBeVisible();
    await expect(previewScreen.segmentSelect()).toHaveCount(0);
    await expect(previewScreen.mobileToggle()).toHaveCount(0);
    const modal = previewScreen.modal().element();
    expect(modal.scrollWidth).toBeLessThanOrEqual(modal.clientWidth);
    const tabs = previewScreen.webTab().element().parentElement!.getBoundingClientRect();
    const actions = previewScreen.shareButton().element().getBoundingClientRect();
    expect(tabs.right).toBeLessThanOrEqual(actions.left);
    expect((tabs.top + tabs.bottom) / 2).toBeCloseTo((actions.top + actions.bottom) / 2, 0);
    await previewScreen.emailTab().click();
    await expect.element(previewScreen.emailTab()).toHaveAttribute('aria-selected', 'true');
  });

  it.each([1440, 1183, 1024, 800, 640])(
    'keeps a long tier name clear of header actions at %ipx',
    async (width) => {
      await previewViewport(width, 844);
      const name = 'Premium annual membership for independent publishers and supporters';
      fakePreviewWorld({ tiers: [tier({ name, slug: 'premium' })] });
      await renderInApp(
        <PostPreviewModal
          postId={POST_ID}
          previewUrl={PREVIEW_URL}
          open
          onOpenChange={() => {}}
          onPublish={() => {}}
        />,
      );
      await previewScreen.previewAs('Specific tier');
      await expect.element(previewScreen.tierSelect()).toMatchTextContent(name);

      const modal = previewScreen.modal().element();
      expect(modal.scrollWidth).toBeLessThanOrEqual(modal.clientWidth);
      const controls = [
        previewScreen.webTab(),
        previewScreen.emailTab(),
        ...(width >= 800 ? [previewScreen.desktopToggle(), previewScreen.mobileToggle()] : []),
        previewScreen.segmentSelect(),
        previewScreen.tierSelect(),
      ];
      const actions = [
        previewScreen.shareButton(),
        previewScreen.closeButton(),
        previewScreen.publishButton(),
      ];
      for (const control of controls) {
        const bounds = control.element().getBoundingClientRect();
        expect(bounds.left).toBeGreaterThanOrEqual(0);
        expect(bounds.right).toBeLessThanOrEqual(width);
        for (const action of actions) {
          const other = action.element().getBoundingClientRect();
          const overlaps =
            bounds.left < other.right &&
            bounds.right > other.left &&
            bounds.top < other.bottom &&
            bounds.bottom > other.top;
          expect(overlaps).toBe(false);
        }
      }
      if (width === 1440) {
        const group = previewScreen.tierSelect().element().parentElement!.getBoundingClientRect();
        expect((group.left + group.right) / 2).toBeCloseTo(width / 2, 0);
      }
      await previewScreen.tierSelect().click();
      await expect.element(previewScreen.option(name)).toBeVisible();
    },
  );

  it('limits desktop emails to 720px on a muted canvas', async () => {
    await previewViewport(1440, 900);
    fakePreviewWorld();
    fakeEmailPreview();
    await renderPreviewModal();
    await previewScreen.emailTab().click();
    await expect.element(previewScreen.emailFrame()).toBeVisible();

    const email = previewScreen.emailChrome().element();
    expect(email.getBoundingClientRect().width).toBe(720);
    expect(getComputedStyle(email.parentElement!).backgroundColor).not.toBe(
      getComputedStyle(previewScreen.modal().element()).backgroundColor,
    );
  });

  it('keeps long newsletter names clear of the test button on narrow screens', async () => {
    await previewViewport(390, 844);
    fakePreviewWorld({
      newsletters: [
        newsletter({
          name: 'Weekly roundup',
          slug: 'weekly-roundup',
          sender_email: 'zimo@ghost.org',
        }),
        newsletter({ name: 'Monthly roundup', slug: 'monthly-roundup' }),
      ],
    });
    fakeEmailPreview();
    await renderPreviewModal();
    await previewScreen.emailTab().click();
    await expect.element(previewScreen.emailFrame()).toBeVisible();
    await expect
      .element(previewScreen.newsletterSelect())
      .toMatchTextContent('Weekly roundup <zimo@ghost.org>');

    const trigger = previewScreen.newsletterSelect().element();
    const label = trigger.querySelector('span')!;
    const testButton = previewScreen.testEmailButton().element();
    expect(trigger.getBoundingClientRect().right).toBeLessThan(
      testButton.getBoundingClientRect().left,
    );
    expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
      trigger.getBoundingClientRect().right,
    );
    expect(label.scrollWidth).toBeGreaterThan(label.clientWidth);
    expect(getComputedStyle(label).overflow).toBe('hidden');
    expect(testButton.scrollWidth).toBeLessThanOrEqual(testButton.clientWidth);
    expect(testButton.getBoundingClientRect().right).toBeLessThanOrEqual(390);

    await previewScreen.newsletterSelect().click();
    await expect.element(previewScreen.option('Weekly roundup <zimo@ghost.org>')).toBeVisible();
  });

  it('switches the frame to a mobile viewport without clipping its top', async () => {
    await previewViewport(1183, 844);
    fakePreviewWorld();
    await renderPreviewModal();

    await expect.element(previewScreen.browserChrome()).not.toHaveClass('w-[380px]');

    await previewScreen.mobileToggle().click();
    await page.viewport(390, 844);

    await expect.element(previewScreen.browserChrome()).toHaveClass('w-[380px]');
    const chrome = previewScreen.browserChrome().element();
    const canvas = chrome.parentElement!;
    expect(chrome.getBoundingClientRect().top).toBeCloseTo(
      canvas.getBoundingClientRect().top + parseFloat(getComputedStyle(canvas).paddingTop),
      0,
    );
    expect(canvas.scrollTop).toBe(0);
    expect(chrome.getBoundingClientRect().bottom).toBeGreaterThan(
      canvas.getBoundingClientRect().bottom,
    );
  });

  it('has nothing to preview, copy or open before the post is first saved', async () => {
    fakePreviewWorld();
    await renderPreviewModal({ previewUrl: '' });

    await expect.element(previewScreen.unavailable()).toBeVisible();
    await expect(previewScreen.browserFrame()).toHaveCount(0);
    await expect.element(previewScreen.shareButton()).toBeDisabled();
    await expect(previewScreen.openInNewTabLink()).toHaveCount(0);
  });

  it('copies the preview link for the selected audience', async () => {
    fakePreviewWorld();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await renderPreviewModal();

    await previewScreen.previewAs('Paid member');
    await previewScreen.shareButton().click();
    await expect.element(previewScreen.openInNewTabLink()).toHaveAttribute('target', '_blank');
    await previewScreen.copyLinkButton().click();

    await expect
      .poll(() => writeText.mock.calls.at(-1)?.[0])
      .toBe(`${PREVIEW_URL}?member_status=paid`);
    await previewScreen.shareButton().click();
    await expect
      .element(previewScreen.openInNewTabLink())
      .toHaveAttribute('href', `${PREVIEW_URL}?member_status=paid`);
  });

  it('previews the email for the selected audience', async () => {
    fakePreviewWorld({ tiers: [tier({ name: 'Gold', slug: 'gold' })] });
    const previewApi = fakeEmailPreview();
    await renderPreviewModal();

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.emailSubject()).toMatchTextContent('Hello subject');
    await expect.element(previewScreen.emailFrom()).toMatchTextContent('Weekly digest');
    await expect.poll(() => previewApi.lastRequest?.url).toContain('member_status=free');
    await expect.poll(() => previewApi.lastRequest?.url).toContain('newsletter=weekly-digest');

    await previewScreen.previewAs('Specific tier');

    await expect.poll(() => previewApi.lastRequest?.url).toContain('member_status=paid');
    await expect.poll(() => previewApi.lastRequest?.url).toContain('member_tier=gold');
  });

  it('renders the email HTML in a sandboxed frame', async () => {
    fakePreviewWorld();
    fakeEmailPreview();
    await renderPreviewModal();

    await previewScreen.emailTab().click();

    const frame = previewScreen.emailFrame();
    await expect
      .element(frame)
      .toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
    const srcdoc = () => frame.query()?.getAttribute('srcdoc');
    await expect.poll(srcdoc).toContain('Hello from the email');
    await expect.poll(srcdoc).toContain('scrollbar-width: thin');
  });

  it('warns that an email over 100kB may be clipped', async () => {
    fakePreviewWorld();
    fakeAdminEndpoint('GET', new RegExp(`^/email_previews/posts/${POST_ID}/`), {
      email_previews: [
        {
          html: `<html><body>${'a'.repeat(150 * 1024)}</body></html>`,
          plaintext: '',
          subject: 'Hello subject',
        },
      ],
    });
    await renderPreviewModal({
      post: {
        id: POST_ID,
        displayName: 'post',
        status: 'draft',
        title: 'Hello from React',
        updatedAt: '2026-09-02T09:00:00.000Z',
      },
    });

    await previewScreen.emailTab().click();

    await expect
      .element(previewScreen.emailSizeWarning())
      .toMatchTextContent('This newsletter is 150kB');
    await expect
      .element(previewScreen.emailSizeWarning())
      .toMatchTextContent(
        'Emails may get clipped in the inbox behind a “View entire message” link when they’re over 100kB.',
      );
  });

  it('previews the email for another newsletter', async () => {
    fakePreviewWorld({
      newsletters: [
        newsletter({ name: 'Weekly digest', slug: 'weekly-digest' }),
        newsletter({ name: 'Monthly roundup', slug: 'monthly-roundup' }),
      ],
    });
    const previewApi = fakeEmailPreview();
    await renderPreviewModal();

    await previewScreen.emailTab().click();
    await previewScreen.newsletterSelect().click();
    await previewScreen.option('Monthly roundup').click();

    await expect.poll(() => previewApi.lastRequest?.url).toContain('newsletter=monthly-roundup');
  });

  it('offers every newsletter, past the first page of the browse', async () => {
    fakeTiers([]);
    const first = newsletter({ name: 'Weekly digest', slug: 'weekly-digest' });
    const second = newsletter({ name: 'Monthly roundup', slug: 'monthly-roundup' });
    // `limit=all` is capped by Core, so the site's newsletters can span several pages.
    const newslettersApi = fakeAdminEndpoint('GET', /^\/newsletters\/\?/, ({ url }) => {
      const params = new URL(url).searchParams;
      if (params.get('filter')) {
        return browseResponse('newsletters', [], { limit: 1 });
      }

      return browseResponse('newsletters', [first, second], {
        page: Number(params.get('page') ?? '1'),
        limit: 1,
      });
    });
    const previewApi = fakeEmailPreview();
    await renderPreviewModal({ newsletterSlug: 'monthly-roundup' });

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Monthly roundup');
    await expect.poll(() => newslettersApi.requests.length).toBe(2);
    expect(new URL(newslettersApi.requests[1].url).searchParams.get('page')).toBe('2');
    // A newsletter past the first page must not be taken for one that has been archived.
    expect(
      newslettersApi.requests.some((request) => new URL(request.url).searchParams.get('filter')),
    ).toBe(false);
    await expect.poll(() => previewApi.lastRequest?.url).toContain('newsletter=monthly-roundup');
  });

  it('preselects the post’s own newsletter', async () => {
    fakePreviewWorld({
      newsletters: [
        newsletter({ name: 'Weekly digest', slug: 'weekly-digest' }),
        newsletter({ name: 'Monthly roundup', slug: 'monthly-roundup' }),
      ],
    });
    const previewApi = fakeEmailPreview();
    await renderPreviewModal({ newsletterSlug: 'monthly-roundup' });

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Monthly roundup');
    await expect.poll(() => previewApi.lastRequest?.url).toContain('newsletter=monthly-roundup');
  });

  it.each([
    ['the fallback newsletter for a post without one', undefined, 'Monthly roundup'],
    ['the post’s own newsletter over the fallback', 'weekly-digest', 'Weekly digest'],
  ])('preselects %s', async (_case, newsletterSlug, expected) => {
    fakePreviewWorld({
      newsletters: [
        newsletter({ name: 'Weekly digest', slug: 'weekly-digest' }),
        newsletter({ name: 'Monthly roundup', slug: 'monthly-roundup' }),
      ],
    });
    fakeEmailPreview();
    await renderPreviewModal({ newsletterSlug, fallbackNewsletterSlug: 'monthly-roundup' });

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent(expected);
  });

  it('keeps the post’s archived newsletter selected everywhere', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    const archived = newsletter({
      name: 'Retired letter',
      slug: 'retired-letter',
      status: 'archived',
    });
    fakeTiers([]);
    fakeNewsletters(({ filter }) =>
      filter?.includes("slug:'retired-letter'")
        ? [archived]
        : [newsletter({ name: 'Weekly digest', slug: 'weekly-digest' })],
    );
    const previewApi = fakeEmailPreview();
    const sendApi = fakeTestEmailSend();
    await renderPreviewModal({ newsletterSlug: 'retired-letter' });

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterSelect()).toMatchTextContent('Retired letter');
    await expect.poll(() => previewApi.lastRequest?.url).toContain('newsletter=retired-letter');

    await previewScreen.testEmailButton().click();
    await previewScreen.sendTestEmailButton().click();

    await expect
      .poll(() => sendApi.lastRequest?.body)
      .toMatchObject({ newsletter: 'retired-letter' });
  });

  it('blocks email actions while the post newsletter is being looked up', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    const archived = newsletter({
      name: 'Retired letter',
      slug: 'retired-letter',
      status: 'archived',
    });
    fakePreviewWorld();
    let releaseLookup = () => {};
    const lookupApi = fakeAdminEndpoint(
      'GET',
      /^\/newsletters\/\?.*filter=slug(?:%3A|:)(?:%27|')retired-letter/,
      () =>
        new Promise((resolve) => {
          releaseLookup = () =>
            resolve({
              newsletters: [archived],
              meta: {
                pagination: {
                  page: 1,
                  limit: 1,
                  pages: 1,
                  total: 1,
                  next: null,
                  prev: null,
                },
              },
            });
        }),
    );
    const previewApi = fakeEmailPreview();
    const sendApi = fakeTestEmailSend();
    await renderPreviewModal({ newsletterSlug: 'retired-letter' });

    await previewScreen.emailTab().click();
    await expect.poll(() => lookupApi.requests.length).toBe(1);

    await expect.element(previewScreen.testEmailButton()).toBeDisabled();
    expect(previewApi.requests).toHaveLength(0);
    expect(sendApi.requests).toHaveLength(0);

    releaseLookup();

    await expect.element(previewScreen.testEmailButton()).toBeEnabled();
    await expect.poll(() => previewApi.requests.length).toBe(1);
  });

  it('reports and retries a failed newsletter lookup', async () => {
    fakePreviewWorld();
    const lookupApi = fakeAdminEndpoint(
      'GET',
      /^\/newsletters\/\?limit=all/,
      { errors: [{ message: 'Could not load newsletters' }] },
      { status: 500 },
    );
    const previewApi = fakeEmailPreview();
    await renderPreviewModal();

    await previewScreen.emailTab().click();

    await expect.element(page.getByTestId(postPreviewNewslettersError)).toBeVisible();
    await expect.element(previewScreen.testEmailButton()).toBeDisabled();
    expect(previewApi.requests).toHaveLength(0);

    await previewScreen.retryButton().click();
    await expect.poll(() => lookupApi.requests.length).toBe(2);
  });

  it('reports and retries a failed post-newsletter lookup', async () => {
    fakePreviewWorld();
    const lookupApi = fakeAdminEndpoint(
      'GET',
      /^\/newsletters\/\?.*filter=slug(?:%3A|:)(?:%27|')retired-letter/,
      { errors: [{ message: 'Could not load newsletter' }] },
      { status: 500 },
    );
    const previewApi = fakeEmailPreview();
    await renderPreviewModal({ newsletterSlug: 'retired-letter' });

    await previewScreen.emailTab().click();

    await expect.element(page.getByTestId(postPreviewNewslettersError)).toBeVisible();
    await expect.element(previewScreen.testEmailButton()).toBeDisabled();
    expect(previewApi.requests).toHaveLength(0);

    await previewScreen.retryButton().click();
    await expect.poll(() => lookupApi.requests.length).toBe(2);
  });

  it('cannot send when the post’s newsletter has been deleted', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    fakeTiers([]);
    fakeNewsletters(({ filter }) =>
      filter?.includes('slug:')
        ? []
        : [newsletter({ name: 'Weekly digest', slug: 'weekly-digest' })],
    );
    const previewApi = fakeEmailPreview();
    const sendApi = fakeTestEmailSend();
    await renderPreviewModal({ newsletterSlug: 'deleted-letter' });

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.newsletterMissing()).toBeVisible();
    await expect(previewScreen.emailFrom()).toHaveCount(0);

    await expect.element(previewScreen.testEmailButton()).toBeDisabled();
    await expect(previewScreen.sendTestEmailButton()).toHaveCount(0);
    expect(previewApi.requests).toHaveLength(0);
    expect(sendApi.requests).toHaveLength(0);
  });

  it('refreshes the email preview after saving and reopening', async () => {
    fakePreviewWorld();
    let subject = 'Original subject';
    const previewApi = fakeAdminEndpoint(
      'GET',
      new RegExp(`^/email_previews/posts/${POST_ID}/`),
      () => ({
        email_previews: [
          {
            html: '<html><head></head><body>Hello from the email</body></html>',
            plaintext: 'Hello from the email',
            subject,
          },
        ],
      }),
    );
    const onBeforeOpen = vi.fn(() => Promise.resolve());
    await renderInApp(<DirtyGatedPreview onBeforeOpen={onBeforeOpen} />);

    await page.getByRole('button', { name: 'Open preview' }).click();
    await previewScreen.emailTab().click();
    await expect.element(previewScreen.emailSubject()).toMatchTextContent('Original subject');
    expect(previewApi.requests).toHaveLength(1);

    await previewScreen.closeButton().click();
    subject = 'Updated subject';
    await page.getByRole('button', { name: 'Open preview' }).click();

    await expect.element(previewScreen.emailSubject()).toMatchTextContent('Updated subject');
    expect(previewApi.requests).toHaveLength(2);
    expect(onBeforeOpen).toHaveBeenCalledTimes(2);
  });

  it('sends a test email to the current user for the selected audience', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    fakePreviewWorld();
    fakeEmailPreview();
    const sendApi = fakeTestEmailSend();
    await renderPreviewModal();

    await previewScreen.emailTab().click();
    await previewScreen.testEmailButton().click();

    await expect.element(previewScreen.testEmailInput()).toHaveValue(CURRENT_USER_EMAIL);

    await previewScreen.sendTestEmailButton().click();

    await expect
      .poll(() => sendApi.lastRequest?.body)
      .toEqual({
        emails: [CURRENT_USER_EMAIL],
        newsletter: 'weekly-digest',
        member_status: 'free',
      });
  });

  it('sends a test email to another address', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    fakePreviewWorld();
    fakeEmailPreview();
    const sendApi = fakeTestEmailSend();
    await renderPreviewModal();

    await previewScreen.emailTab().click();
    await previewScreen.testEmailButton().click();
    await previewScreen.testEmailInput().fill('someone@example.com');
    await previewScreen.sendTestEmailButton().click();

    await expect
      .poll(() => sendApi.lastRequest?.body)
      .toMatchObject({
        emails: ['someone@example.com'],
      });
  });

  it('reports a rejected test send', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    fakePreviewWorld();
    fakeEmailPreview();
    fakeAdminEndpoint(
      'POST',
      new RegExp(`^/email_previews/posts/${POST_ID}/`),
      { errors: [{ message: 'Email could not be sent, verify mail settings' }] },
      { status: 422 },
    );
    await renderPreviewModal();

    await previewScreen.emailTab().click();
    await previewScreen.testEmailButton().click();
    await previewScreen.sendTestEmailButton().click();

    await expect.element(previewScreen.toastWithText(/Email could not be sent/)).toBeVisible();
  });

  it('rejects an address that is not an email before sending', async () => {
    installBootOverrides({ browseConfig: { response: configWithMailgun() } });
    fakePreviewWorld();
    fakeEmailPreview();
    const sendApi = fakeTestEmailSend();
    await renderPreviewModal();

    await previewScreen.emailTab().click();
    await previewScreen.testEmailButton().click();
    await previewScreen.testEmailInput().fill('not-an-email');
    await previewScreen.sendTestEmailButton().click();

    await expect.element(previewScreen.toastWithText('Please enter a valid email')).toBeVisible();
    expect(sendApi.requests).toHaveLength(0);
  });

  it('has no email preview for a contributor', async () => {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Contributor' })];
    installBootOverrides({ browseMe: { response: me } });
    fakePreviewWorld();
    await renderPreviewModal();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    await expect(previewScreen.emailTab()).toHaveCount(0);
  });

  it('never asks a contributor, who cannot read tiers, for them', async () => {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Contributor' })];
    installBootOverrides({ browseMe: { response: me } });
    fakeNewsletters([]);
    const tiersApi = fakeAdminEndpoint(
      'GET',
      /^\/tiers\//,
      { errors: [{ message: 'You do not have permission to browse tiers' }] },
      { status: 403 },
    );
    await renderPreviewModal();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    await previewScreen.segmentSelect().click();
    await expect.element(previewScreen.option('Paid member')).toBeVisible();
    await expect(previewScreen.option('Specific tier')).toHaveCount(0);
    await expect(previewScreen.toastWithText(/permission to browse tiers/)).toHaveCount(0);
    expect(tiersApi.requests).toHaveLength(0);
  });

  it('lets an author preview email without offering a test send', async () => {
    const me = currentUserResponse();
    me.users[0].roles = [staffRole({ name: 'Author' })];
    installBootOverrides({ browseMe: { response: me } });
    fakePreviewWorld();
    fakeEmailPreview();
    await renderPreviewModal();

    await previewScreen.emailTab().click();

    await expect.element(previewScreen.emailFrame()).toBeVisible();
    await expect(previewScreen.testEmailButton()).toHaveCount(0);
  });

  it('has no email preview when members are disabled', async () => {
    installBootOverrides({
      browseSettings: {
        response: settingsResponse({ settings: { members_enabled: false } }),
      },
    });
    fakePreviewWorld();
    await renderPreviewModal();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    await expect(previewScreen.emailTab()).toHaveCount(0);
  });

  it('has no email preview when newsletters are disabled', async () => {
    installBootOverrides({
      browseSettings: {
        response: settingsResponse({ settings: { editor_default_email_recipients: 'disabled' } }),
      },
    });
    fakePreviewWorld();
    await renderPreviewModal();

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    await expect(previewScreen.emailTab()).toHaveCount(0);
  });

  it('has no email preview for a page', async () => {
    fakePreviewWorld();
    await renderPreviewModal({ isPost: false });

    await expect.element(previewScreen.browserFrame()).toBeVisible();
    await expect(previewScreen.emailTab()).toHaveCount(0);
  });
});
