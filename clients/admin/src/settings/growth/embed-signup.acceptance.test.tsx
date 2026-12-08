import { describe, expect, it, onTestFinished } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import {
  PREVIEW_RENDERER_ORIGIN,
  configResponse,
  failFrameOrigin,
  fakeFrameFile,
  fakeSettingsScreens,
  renderAdminApp,
  servePreviewRenderer,
  settingsResponse,
} from '@test-utils/acceptance';

const SIGNUP_FORM_URL = (configResponse().config.signupForm as { url: string }).url;
const SITE_TITLE = String(
  settingsResponse().settings.find((setting) => setting.key === 'title')?.value,
);

type FormReport = { origin: string; title: string | null; background: string };

// Stands in for the signup form script, which the preview loads from another host. Like the real
// one, it draws the form in a frame of its own. It reports where it ran and with which options, and
// each time its field takes focus or input or its form is submitted, to every window above it: the
// tests run in a frame of their own.
const signupFormStandIn = `(function () {
  var script = document.currentScript;
  function post(message) {
    for (var t = window.parent; ; t = t.parent) { t.postMessage(message, '*'); if (t === t.parent) break; }
  }
  var heading = document.createElement('h1');
  heading.textContent = script.dataset.title || '';
  var frame = document.createElement('iframe');
  frame.srcdoc = '<!doctype html><form><input aria-label="Email"><button>Subscribe</button></form>';
  frame.addEventListener('load', function () {
    var form = frame.contentDocument.querySelector('form');
    form.querySelector('input').addEventListener('focus', function () { post({signupFormInput: 'focus'}); });
    form.querySelector('input').addEventListener('input', function () { post({signupFormInput: 'input'}); });
    form.addEventListener('submit', function (event) { event.preventDefault(); post({signupFormInput: 'submit'}); });
  });
  script.parentElement.insertBefore(heading, script);
  script.parentElement.insertBefore(frame, script);
  post({signupForm: {
    origin: self.origin,
    title: script.dataset.title || null,
    background: getComputedStyle(document.body).backgroundColor
  }});
})();`;

// What reached the form's field and form, in order
function formInput(): string[] {
  const received: string[] = [];
  const listener = (event: MessageEvent<{ signupFormInput?: string } | null>) => {
    if (event.data?.signupFormInput) {
      received.push(event.data.signupFormInput);
    }
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return received;
}

// What the form reported from each window it ran in, latest last
function formReports(): Map<MessageEventSource, FormReport> {
  const reports = new Map<MessageEventSource, FormReport>();
  const listener = (event: MessageEvent<{ signupForm?: FormReport } | null>) => {
    if (event.source && event.data?.signupForm) {
      reports.set(event.source, event.data.signupForm);
    }
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return reports;
}

const visibleRendererFrame = () =>
  document.querySelector<HTMLIFrameElement>('iframe[data-renderer][data-visible="true"]');

// What the form in the preview on screen reported
const shownForm = (reports: Map<MessageEventSource, FormReport>) => {
  const frameWindow = visibleRendererFrame()?.contentWindow;
  return frameWindow ? (reports.get(frameWindow) ?? null) : null;
};

describe('Embeddable signup form', () => {
  it("shows the preview in Admin's own frames with no flags", async () => {
    fakeSettingsScreens();
    await renderAdminApp('/settings/embed-signup-form/show');

    const preview = page.getByTitle('Buffered Preview 1');
    await expect.element(preview).toBeInTheDocument();
    await expect
      .poll(() =>
        [...document.querySelectorAll('iframe')].some((frame) =>
          frame.contentDocument?.querySelector(`script[src="${SIGNUP_FORM_URL}"]`),
        ),
      )
      .toBe(true);
    expect(document.querySelector('iframe[data-renderer]')).toBeNull();
  });

  // With the `isolatedPreviews` flag, the preview renders through the preview renderer
  describe('with isolated previews', () => {
    it("shows the form in the renderer's frame and follows the settings", async () => {
      const reports = formReports();
      await fakeFrameFile(SIGNUP_FORM_URL, signupFormStandIn, 'text/javascript');
      fakeSettingsScreens();
      await renderAdminApp('/settings/embed-signup-form/show', {
        labs: { isolatedPreviews: true },
        config: await servePreviewRenderer(),
      });

      await expect
        .poll(() => shownForm(reports))
        .toEqual({
          origin: PREVIEW_RENDERER_ORIGIN,
          title: SITE_TITLE,
          background: 'rgb(8, 9, 12)',
        });
      expect(visibleRendererFrame()?.dataset.renderer).toBe(PREVIEW_RENDERER_ORIGIN);

      await page.getByLabelText('Background color').click();
      await page.getByRole('button', { name: 'Light' }).click();
      await expect.poll(() => shownForm(reports)?.background).toBe('rgb(255, 255, 255)');

      // The minimal layout has no title
      await page.getByRole('radio', { name: 'Minimal' }).click();
      await expect.poll(() => shownForm(reports)?.title).toBeNull();
      expect(shownForm(reports)?.origin).toBe(PREVIEW_RENDERER_ORIGIN);
    });

    it('takes no input from the keyboard', async () => {
      const reports = formReports();
      const received = formInput();
      await fakeFrameFile(SIGNUP_FORM_URL, signupFormStandIn, 'text/javascript');
      fakeSettingsScreens();
      await renderAdminApp('/settings/embed-signup-form/show', {
        labs: { isolatedPreviews: true },
        config: await servePreviewRenderer(),
      });
      await expect.poll(() => shownForm(reports)?.origin).toBe(PREVIEW_RENDERER_ORIGIN);
      const preview = visibleRendererFrame()!;

      // From the element before the preview, Tab goes past it
      preview.focus();
      for (let i = 0; i < 5 && document.activeElement === preview; i += 1) {
        await userEvent.tab({ shift: true });
      }
      expect(document.activeElement).not.toBe(preview);
      await userEvent.tab();
      expect(document.activeElement).not.toBe(preview);
      // Focused all the same, it takes no typing and no Enter
      preview.focus();
      await userEvent.keyboard('reader@example.com{Enter}');
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      expect(received).toEqual([]);
    });

    it("shows the background without a form when the form's script doesn't load", async () => {
      const reports = formReports();
      await failFrameOrigin(new URL(SIGNUP_FORM_URL).origin);
      fakeSettingsScreens();
      await renderAdminApp('/settings/embed-signup-form/show', {
        labs: { isolatedPreviews: true },
        config: await servePreviewRenderer(),
      });

      await expect.poll(visibleRendererFrame).not.toBeNull();
      expect(page.getByRole('alert').query()).toBeNull();
      expect(reports.size).toBe(0);
    });
  });
});
