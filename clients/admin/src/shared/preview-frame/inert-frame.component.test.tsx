import { describe, expect, it, vi } from 'vitest';
import { renderInApp } from '@test-utils/acceptance';
import InertFrame from './inert-frame';

// The measuring twin holds the same document as the frame people see, where the test can read it
const twin = () =>
  document.querySelector<HTMLIFrameElement>('[data-testid="email-measure"]')!.contentDocument;

describe('InertFrame', () => {
  it('lays the email out with its links opening in a new tab, and its own base address', async () => {
    await renderInApp(
      <InertFrame
        data-testid="email"
        html={`<!doctype html><html><head><base href="https://example.com/blog/" target="_self"></head><body>
          <a id="relative" href="about/">About</a>
          <div id="host"><template shadowrootmode="open"><a href="https://example.com/">Read</a></template></div>
        </body></html>`}
        title="Email"
      />,
    );

    await expect.poll(() => twin()?.getElementById('relative')).toBeTruthy();
    const link = twin()!.getElementById('relative') as HTMLAnchorElement;
    expect(link.href).toBe('https://example.com/blog/about/');
    expect(link.target).toBe('_blank');
    expect(twin()!.querySelector('base')?.target).toBe('_blank');
    expect(twin()!.getElementById('host')?.shadowRoot).toBeNull();
  });

  it("reports a fallback height when the email can't be measured", async () => {
    const onHeight = vi.fn();
    // Hidden, so the frame has no viewport, and empty, so its content has no height either
    await renderInApp(
      <div style={{ display: 'none' }}>
        <InertFrame
          data-testid="email"
          html='<!doctype html><html><body style="margin: 0"></body></html>'
          title="Email"
          onHeight={onHeight}
        />
      </div>,
    );

    await expect.poll(() => onHeight.mock.calls, { timeout: 6000 }).toEqual([[600]]);
  });
});
