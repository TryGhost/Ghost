import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { imageUrlToDataUrl } from '../../../src/utils/image';

describe('imageUrlToDataUrl', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns data URL directly if input is already a data URL', async () => {
    const dataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const result = await imageUrlToDataUrl(dataUrl);
    expect(result).toBe(dataUrl);
  });

  it('returns blob URL directly if input is already a blob URL', async () => {
    const blobUrl = 'blob:http://localhost:2368/1234-5678';
    const result = await imageUrlToDataUrl(blobUrl);
    expect(result).toBe(blobUrl);
  });

  it('converts same-origin or CORS-enabled image to data URL successfully', async () => {
    const mockBlob = new Blob(['fake-image-bytes'], { type: 'image/png' });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(mockBlob),
    } as unknown as Response);

    const result = await imageUrlToDataUrl('https://example.com/avatar.png');
    expect(result).toMatch(/^data:image\/png;base64,/);
    expect(globalThis.fetch).toHaveBeenCalledWith('https://example.com/avatar.png', {
      mode: 'cors',
    });
  });

  it('returns null when fetch fails due to CORS error or network failure', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await imageUrlToDataUrl('https://cross-origin-cdn.com/avatar.png');
    expect(result).toBeNull();
  });

  it('returns null when response status is not ok (e.g. 404 or 500)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
    } as unknown as Response);

    const result = await imageUrlToDataUrl('https://example.com/not-found.png');
    expect(result).toBeNull();
  });
});
