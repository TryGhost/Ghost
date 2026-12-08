import { describe, expect, it, onTestFinished } from 'vitest';
import { page } from 'vitest/browser';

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

// Stands in for the signup form script, which the preview loads from another host. It shows a form
// and reports where it ran and with which options to every window above it: the tests run in a
// frame of their own.
const signupFormStandIn = `(function () {
  var script = document.currentScript;
  var form = document.createElement('form');
  form.innerHTML = '<h1></h1><input aria-label="Email"><button>Subscribe</button>';
  form.querySelector('h1').textContent = script.dataset.title || '';
  script.parentElement.insertBefore(form, script);
  var report = {signupForm: {
    origin: self.origin,
    title: script.dataset.title || null,
    background: getComputedStyle(document.body).backgroundColor
  }};
  for (var t = window.parent; ; t = t.parent) { t.postMessage(report, '*'); if (t === t.parent) break; }
})();`;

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
