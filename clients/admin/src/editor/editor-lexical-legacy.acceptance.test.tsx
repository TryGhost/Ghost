import { describe, expect, it } from 'vitest';

import {
  fakeAdminEndpoint,
  fakeEditorChrome,
  fakeEditorPost,
  renderAdminApp,
  submittedPost,
  withFastAutosave,
} from '@test-utils/acceptance';
import { editorBody } from '@tryghost/test-data/selectors/editor';
import { editorScreen } from '@/editor/editor.screen';

// Admin picks its Koenig build once per page load, and a test file is one page load,
// so the flag-off build gets a file of its own.
describe('Post editor on Lexical 0.13', () => {
  it('autosaves while the lexicalUpgrade flag is off', async () => {
    fakeEditorChrome();
    fakeAdminEndpoint('GET', /^\/slugs\/post\//, ({ url }) => ({
      slugs: [{ slug: decodeURIComponent(url.split('/slugs/post/')[1].split('/')[0]) }],
    }));
    const saveApi = fakeEditorPost({ tags: [] });
    await renderAdminApp(
      '/editor/post/abc123',
      withFastAutosave({ labs: { lexicalUpgrade: false } }),
    );

    const body = editorScreen.body();
    await expect.element(body).toHaveTextContent('Hello from React');
    // Lexical stamps its version on the editor class from 0.14 on
    const root = document
      .querySelector(`[data-testid="${editorBody}"]`)
      ?.querySelector<HTMLElement & { __lexicalEditor?: object }>('[data-lexical-editor]');
    expect(root?.__lexicalEditor).toBeDefined();
    expect(root?.__lexicalEditor?.constructor).not.toHaveProperty('version');

    await body.fill(`${body.element().textContent ?? ''} and more`);

    await expect.poll(() => saveApi.requests.length).toBe(1);
    expect(submittedPost(saveApi).lexical).toContain('Hello from React and more');
  });
});
