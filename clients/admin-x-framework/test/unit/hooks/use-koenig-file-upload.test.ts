/// <reference types="vitest/globals" />
import { act, renderHook } from '@testing-library/react';
import { type AddressInfo } from 'node:net';
import http from 'node:http';
import { promisify } from 'node:util';
import * as helpers from '../../../src/utils/helpers';

interface RequestOptionsLike {
  sessionExpiryRedirect?: boolean;
}

const fetchApiCalls = vi.hoisted(() => [] as RequestOptionsLike[]);

// Wraps the real transport so uploads still run, and records what each call asked for
vi.mock('../../../src/utils/api/fetch-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/utils/api/fetch-api')>();
  return {
    ...actual,
    useFetchApi: () => {
      const fetchApi = actual.useFetchApi();
      return (endpoint: unknown, options: RequestOptionsLike = {}) => {
        fetchApiCalls.push(options);
        return (fetchApi as (...args: unknown[]) => Promise<unknown>)(endpoint, options);
      };
    },
  };
});

vi.mock('../../../src/hooks/use-host-limits', () => ({ useHostLimits: vi.fn() }));

import { useHostLimits } from '../../../src/hooks/use-host-limits';
import { useKoenigFileUpload } from '../../../src/hooks/use-koenig-file-upload';

function makeFile(name: string, type = 'image/jpeg'): File {
  return new File(['content'], name, { type });
}

// A File reports the size of its contents, so stub it rather than allocate it
function makeFileOfSize(name: string, bytes: number, type?: string): File {
  const file = makeFile(name, type);
  Object.defineProperty(file, 'size', { value: bytes });
  return file;
}

const MB = 1000000;

const UPLOADS_LIMIT = {
  max: 5 * MB,
  error: 'Your plan supports uploads up to {{max}}. Please upgrade to upload larger files.',
};

const withUploadsLimit = (uploads: unknown) => {
  vi.mocked(useHostLimits).mockReturnValue({ uploads } as ReturnType<typeof useHostLimits>);
};

interface UploadResponse {
  body: Record<string, unknown>;
  status?: number;
}

const successfulUploadResponse: UploadResponse = {
  body: {
    images: [{ url: 'https://example.com/image.jpg', ref: null }],
  },
  status: 201,
};

const serverErrorUploadResponse: UploadResponse = {
  body: {
    errors: [{ message: 'File too large', context: 'Max size is 10MB' }],
  },
  status: 413,
};

// HostLimitError responses use a generic `message` and put the specific,
// user-actionable text in `context` (see @tryghost/mw-error-handler).
const hostLimitUploadResponse: UploadResponse = {
  body: {
    errors: [
      {
        type: 'HostLimitError',
        message: 'Host Limit error, cannot upload image.',
        context:
          'Your plan supports uploads up to 5.24288MB. Please upgrade to upload larger files.',
      },
    ],
  },
  status: 403,
};

interface RequestLog {
  method?: string;
  url?: string;
}

describe('useKoenigFileUpload', () => {
  let server: http.Server;
  let baseUrl: string;
  let uploadResponse: UploadResponse;
  let requestLog: RequestLog[];

  beforeEach(async () => {
    uploadResponse = successfulUploadResponse;
    requestLog = [];
    fetchApiCalls.length = 0;
    vi.mocked(useHostLimits).mockReturnValue(undefined);

    server = http.createServer((req, res) => {
      requestLog.push({ method: req.method, url: req.url });

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Credentials': 'true',
        });
        res.end();
        return;
      }

      res.writeHead(uploadResponse.status ?? 200, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Credentials': 'true',
      });

      res.end(JSON.stringify(uploadResponse.body));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });

    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;

    vi.spyOn(helpers, 'getGhostPaths').mockReturnValue({
      subdir: '',
      adminRoot: '/ghost/',
      assetRoot: '/ghost/assets/',
      apiRoot: `${baseUrl}/ghost/api/admin`,
    });
  });

  afterEach(async () => {
    const close = promisify(server.close.bind(server));
    await close();

    vi.restoreAllMocks();
  });

  it('returns initial state', () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    expect(result.current.progress).toBe(0);
    expect(result.current.isLoading).toBe(false);
    expect(result.current.errors).toEqual([]);
    expect(result.current.filesNumber).toBe(0);
    expect(typeof result.current.upload).toBe('function');
  });

  it('validates file extension and returns error for unsupported type', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const badFile = makeFile('document.pdf', 'application/pdf');

    const uploadResult = await act(async () => await result.current.upload([badFile]));

    expect(uploadResult).toBeNull();
    expect(result.current.errors).toHaveLength(1);
    expect(result.current.errors[0].fileName).toBe('document.pdf');
    expect(result.current.errors[0].message).toMatch(/not supported/i);
    expect(result.current.isLoading).toBe(false);
  });

  it('accepts valid image files', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const goodFile = makeFile('photo.jpg', 'image/jpeg');

    const uploadResult = await act(async () => await result.current.upload([goodFile]));

    expect(result.current.errors).toHaveLength(0);
    expect(uploadResult?.[0].url).toBe('https://example.com/image.jpg');
    expect(uploadResult?.[0].fileName).toBe('photo.jpg');
  });

  it('sets isLoading to false after upload completes', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const goodFile = makeFile('photo.jpg');
    await act(async () => {
      await result.current.upload([goodFile]);
    });

    expect(result.current.isLoading).toBe(false);
  });

  it('POSTs to the correct image upload endpoint', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('photo.jpg');
    await act(async () => {
      await result.current.upload([file]);
    });

    const postRequest = requestLog.find((request) => request.method === 'POST');
    expect(postRequest).toBeDefined();
    expect(postRequest?.url).toContain('/ghost/api/admin/images/upload/');
  });

  it('returns null and sets errors when server returns an error status', async () => {
    uploadResponse = serverErrorUploadResponse;

    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('photo.jpg');
    const uploadResult = await act(async () => await result.current.upload([file]));

    expect(uploadResult).toBeNull();
    expect(result.current.errors).toHaveLength(1);
    expect(result.current.isLoading).toBe(false);
  });

  it('tracks upload progress', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('photo.jpg');
    await act(async () => {
      await result.current.upload([file]);
    });

    // After successful upload, progress should be 100
    expect(result.current.progress).toBe(100);
  });

  it('records the number of files being uploaded', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const files = [makeFile('a.jpg'), makeFile('b.png')];
    await act(async () => {
      await result.current.upload(files);
    });

    expect(result.current.filesNumber).toBe(2);
  });

  it('clears previous errors on a new successful upload', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const badFile = makeFile('doc.pdf');
    await act(async () => {
      await result.current.upload([badFile]);
    });
    expect(result.current.errors).toHaveLength(1);

    uploadResponse = successfulUploadResponse;
    const goodFile = makeFile('photo.jpg');
    await act(async () => {
      await result.current.upload([goodFile]);
    });
    expect(result.current.errors).toHaveLength(0);
  });

  it('extracts error message from server error response', async () => {
    uploadResponse = serverErrorUploadResponse;

    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('photo.jpg');
    await act(async () => {
      await result.current.upload([file]);
    });

    expect(result.current.errors).toHaveLength(1);
    expect(result.current.errors[0].fileName).toBe('photo.jpg');
    expect(result.current.errors[0].message).toBe(
      'Request is larger than the maximum file size the server allows',
    );
  });

  it('prefers the actionable context message over the generic message', async () => {
    uploadResponse = hostLimitUploadResponse;

    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('photo.jpg');
    await act(async () => {
      await result.current.upload([file]);
    });

    expect(result.current.errors).toHaveLength(1);
    expect(result.current.errors[0].fileName).toBe('photo.jpg');
    // The user should see the specific limit text from `context`, not the
    // generic "Host Limit error, cannot upload image." wrapper message.
    expect(result.current.errors[0].message).toBe(
      'Your plan supports uploads up to 5.24288MB. Please upgrade to upload larger files.',
    );
    expect(result.current.errors[0].context).toBe(
      'Your plan supports uploads up to 5.24288MB. Please upgrade to upload larger files.',
    );
  });

  it('does not accumulate errors across repeated failed uploads', async () => {
    uploadResponse = hostLimitUploadResponse;

    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('photo.jpg');

    await act(async () => {
      await result.current.upload([file]);
    });
    expect(result.current.errors).toHaveLength(1);

    // Retrying the same failing upload should replace, not append.
    await act(async () => {
      await result.current.upload([file]);
    });
    expect(result.current.errors).toHaveLength(1);
  });

  it('rejects files with no extension for image type', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    const file = makeFile('README', 'application/octet-stream');
    const uploadResult = await act(async () => await result.current.upload([file]));

    expect(uploadResult).toBeNull();
    expect(result.current.errors).toHaveLength(1);
    expect(result.current.errors[0].fileName).toBe('README');
    expect(result.current.errors[0].message).toMatch(/not supported/i);
  });

  it('skips validation for file type and accepts any extension', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('file'));

    const file = makeFile('document.xyz', 'application/octet-stream');
    const uploadResult = await act(async () => await result.current.upload([file]));

    expect(uploadResult).not.toBeNull();
    expect(result.current.errors).toHaveLength(0);
  });

  it('keeps the session-expiry redirect when the caller asks for nothing', async () => {
    const { result } = renderHook(() => useKoenigFileUpload('image'));

    await act(async () => {
      await result.current.upload([makeFile('photo.jpg')]);
    });

    expect(fetchApiCalls[0]?.sessionExpiryRedirect).toBeUndefined();
  });

  it('passes the session-expiry opt-out to the transport', async () => {
    const { result } = renderHook(() =>
      useKoenigFileUpload('image', { sessionExpiryRedirect: false }),
    );

    await act(async () => {
      await result.current.upload([makeFile('photo.jpg')]);
    });

    expect(fetchApiCalls[0]?.sessionExpiryRedirect).toBe(false);
  });

  it('accepts all supported image extensions', async () => {
    const supportedExtensions = ['gif', 'jpg', 'jpeg', 'png', 'svg', 'svgz', 'webp'];

    for (const ext of supportedExtensions) {
      const { result } = renderHook(() => useKoenigFileUpload('image'));
      const file = makeFile(`image.${ext}`);
      const uploadResult = await act(async () => await result.current.upload([file]));
      // Each valid extension should produce a successful upload result
      expect(uploadResult).not.toBeNull();
    }
  });

  describe('uploads limit', () => {
    const posted = () => requestLog.some((request) => request.method === 'POST');

    it.each([
      ['file', 'archive.zip'],
      ['video', 'clip.mp4'],
      ['audio', 'song.mp3'],
      ['mediaThumbnail', 'poster.jpg'],
    ] as const)('rejects an oversized %s before sending it', async (type, name) => {
      withUploadsLimit(UPLOADS_LIMIT);
      const { result } = renderHook(() => useKoenigFileUpload(type));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize(name, 5 * MB + 1)]),
      );

      expect(uploadResult).toBeNull();
      expect(posted()).toBe(false);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.errors).toEqual([
        {
          fileName: name,
          message: 'Your plan supports uploads up to 5MB. Please upgrade to upload larger files.',
        },
      ]);
    });

    it('uploads a file exactly at the limit', async () => {
      withUploadsLimit(UPLOADS_LIMIT);
      const { result } = renderHook(() => useKoenigFileUpload('file'));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize('archive.zip', 5 * MB)]),
      );

      expect(uploadResult).not.toBeNull();
      expect(posted()).toBe(true);
      expect(result.current.errors).toHaveLength(0);
    });

    it('leaves images to the server, which does not apply the limit to them', async () => {
      withUploadsLimit(UPLOADS_LIMIT);
      const { result } = renderHook(() => useKoenigFileUpload('image'));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize('photo.jpg', 50 * MB)]),
      );

      expect(uploadResult).not.toBeNull();
      expect(posted()).toBe(true);
    });

    it('does not check sizes when the host sets no uploads limit', async () => {
      const { result } = renderHook(() => useKoenigFileUpload('video'));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize('clip.mp4', 1000 * MB)]),
      );

      expect(uploadResult).not.toBeNull();
      expect(posted()).toBe(true);
    });

    it.each([['5MB'], [true], [''], [-1]])(
      'leaves an invalid limit of %j to the server, as the server leaves it unlimited',
      async (max) => {
        withUploadsLimit({ ...UPLOADS_LIMIT, max });
        const { result } = renderHook(() => useKoenigFileUpload('file'));

        const uploadResult = await act(
          async () => await result.current.upload([makeFileOfSize('archive.zip', 50 * MB)]),
        );

        expect(uploadResult).not.toBeNull();
        expect(posted()).toBe(true);
      },
    );

    it('shows the refusal of an older server that still applies an invalid limit', async () => {
      // Servers before the strict rules read a max of '' as 0, and refuse every upload.
      withUploadsLimit({ ...UPLOADS_LIMIT, max: '' });
      uploadResponse = hostLimitUploadResponse;
      const { result } = renderHook(() => useKoenigFileUpload('file'));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize('archive.zip', 1 * MB)]),
      );

      expect(uploadResult).toBeNull();
      expect(posted()).toBe(true);
      expect(result.current.errors[0]?.message).toBe(
        'Your plan supports uploads up to 5.24288MB. Please upgrade to upload larger files.',
      );
    });

    it('sends a file over a limit that an older server does not load, and accepts its success', async () => {
      // Servers before the strict rules do not load a limit with an empty count query, so they
      // accept any size. Servers with the rules ignore the field and refuse with a 403.
      withUploadsLimit({ ...UPLOADS_LIMIT, currentCountQuery: null });
      const { result } = renderHook(() => useKoenigFileUpload('file'));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize('archive.zip', 5 * MB + 1)]),
      );

      expect(posted()).toBe(true);
      expect(uploadResult).not.toBeNull();
      expect(result.current.errors).toHaveLength(0);
    });

    it('checks a limit written as digits as that number', async () => {
      withUploadsLimit({ ...UPLOADS_LIMIT, max: '5000000' });
      const { result } = renderHook(() => useKoenigFileUpload('file'));

      await act(async () => {
        await result.current.upload([makeFileOfSize('archive.zip', 5 * MB + 1)]);
      });

      expect(posted()).toBe(false);
      expect(result.current.errors[0]?.message).toBe(
        'Your plan supports uploads up to 5MB. Please upgrade to upload larger files.',
      );
    });

    it('falls back to the default message when the limit sets none', async () => {
      withUploadsLimit({ max: 5 * MB });
      const { result } = renderHook(() => useKoenigFileUpload('file'));

      await act(async () => {
        await result.current.upload([makeFileOfSize('archive.zip', 6 * MB)]);
      });

      expect(posted()).toBe(false);
      expect(result.current.errors[0]?.message).toBe(
        'This action would exceed the uploads limit on your current plan.',
      );
    });

    it('falls back to the default message when the configured one is malformed', async () => {
      withUploadsLimit({ max: 5 * MB, error: 'Uploads are capped at {{ max) }}' });
      const { result } = renderHook(() => useKoenigFileUpload('file'));

      const uploadResult = await act(
        async () => await result.current.upload([makeFileOfSize('archive.zip', 6 * MB)]),
      );

      expect(uploadResult).toBeNull();
      expect(posted()).toBe(false);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.errors[0]?.message).toBe(
        'This action would exceed the uploads limit on your current plan.',
      );
    });

    it('reads the limit on the session-expiry policy the caller asked for', () => {
      renderHook(() => useKoenigFileUpload('file', { sessionExpiryRedirect: false }));

      expect(useHostLimits).toHaveBeenCalledWith({
        requestOptions: { sessionExpiryRedirect: false },
      });
    });
  });
});
