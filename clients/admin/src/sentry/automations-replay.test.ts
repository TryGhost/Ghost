import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setTag } from '@sentry/react';
import {
  createAutomationsReplay,
  isAutomationsPath,
  isMembersPath,
  type AutomationsReplay,
} from './automations-replay';

vi.mock('@sentry/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  setTag: vi.fn(),
}));

const MASK = 'data-sentry-automations-mask';

function fakeReplay({ stopFails = false } = {}) {
  return {
    start: vi.fn(),
    stop: vi.fn(() => (stopFails ? Promise.reject(new Error('stop failed')) : Promise.resolve())),
    startBuffering: vi.fn(),
  };
}

describe('isAutomationsPath', () => {
  it.each(['/automations', '/automations/', '/automations/abc123'])('matches %s', (path) => {
    expect(isAutomationsPath(path)).toBe(true);
  });

  it.each(['/', '/posts', '/automationsx', '/settings/automations'])(
    'does not match %s',
    (path) => {
      expect(isAutomationsPath(path)).toBe(false);
    },
  );
});

describe('isMembersPath', () => {
  it.each([
    '/members',
    '/members/',
    '/members/import',
    '/members/abc123',
    '/members-activity',
    '/Members',
    '/MEMBERS/abc123',
    '/Members-Activity',
    '/%6dembers',
    '/%6Dembers/abc123',
  ])('matches %s', (path) => {
    expect(isMembersPath(path)).toBe(true);
  });

  it.each(['/', '/posts', '/membersx', '/settings/members', '/%E0%A4%A'])(
    'does not match %s',
    (path) => {
      expect(isMembersPath(path)).toBe(false);
    },
  );

  it('compares the raw path when it has a malformed escape', () => {
    expect(isMembersPath('/members/%zz')).toBe(true);
  });
});

describe('createAutomationsReplay', () => {
  let automationsReplay: AutomationsReplay | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(setTag).mockClear();
  });

  afterEach(() => {
    automationsReplay?.dispose();
    automationsReplay = undefined;
    vi.useRealTimers();
  });

  it('masks a direct Automations load before the deferred recording starts', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, true, '/automations/abc123');

    expect(document.body.getAttribute(MASK)).toBe('true');
    expect(replay.stop).not.toHaveBeenCalled();

    await vi.runAllTimersAsync();

    expect(replay.stop).toHaveBeenCalledTimes(1);
    expect(replay.start).toHaveBeenCalledTimes(1);
    expect(setTag).toHaveBeenCalledWith('replay_area', 'automations');
  });

  it('starts recording once, on the first visit to Automations', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, true, '/posts');
    await vi.runAllTimersAsync();

    expect(document.body.hasAttribute(MASK)).toBe(false);
    expect(replay.stop).not.toHaveBeenCalled();

    automationsReplay.update('/automations');
    await vi.runAllTimersAsync();
    automationsReplay.update('/posts');
    automationsReplay.update('/automations/abc123');
    await vi.runAllTimersAsync();

    expect(replay.stop).toHaveBeenCalledTimes(1);
    expect(replay.start).toHaveBeenCalledTimes(1);
  });

  it('waits for the deferred check before starting on an early navigation', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, true, '/posts');

    automationsReplay.update('/automations');
    expect(replay.stop).not.toHaveBeenCalled();

    await vi.runAllTimersAsync();
    expect(replay.stop).toHaveBeenCalledTimes(1);
  });

  it('masks only while an Automations route shows', async () => {
    automationsReplay = createAutomationsReplay(fakeReplay(), true, '/automations');
    await vi.runAllTimersAsync();
    expect(document.body.getAttribute(MASK)).toBe('true');

    automationsReplay.update('/posts');
    expect(document.body.hasAttribute(MASK)).toBe(false);
  });

  it('masks member routes without starting a recording', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, true, '/members/abc123');
    await vi.runAllTimersAsync();

    expect(document.body.getAttribute(MASK)).toBe('true');
    expect(replay.stop).not.toHaveBeenCalled();

    automationsReplay.update('/members-activity');
    expect(document.body.getAttribute(MASK)).toBe('true');

    automationsReplay.update('/posts');
    expect(document.body.hasAttribute(MASK)).toBe(false);
  });

  it('masks without recording when the load is not sampled', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, false, '/automations');
    await vi.runAllTimersAsync();

    expect(document.body.getAttribute(MASK)).toBe('true');
    expect(replay.stop).not.toHaveBeenCalled();
  });

  it('falls back to error buffering when the switch fails', async () => {
    const replay = fakeReplay({ stopFails: true });
    automationsReplay = createAutomationsReplay(replay, true, '/automations');
    await vi.runAllTimersAsync();

    expect(replay.start).not.toHaveBeenCalled();
    expect(replay.startBuffering).toHaveBeenCalledTimes(1);
    expect(setTag).not.toHaveBeenCalled();
  });

  it('cancels the deferred check and clears the mask on dispose', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, true, '/automations');

    automationsReplay.dispose();
    await vi.runAllTimersAsync();

    expect(document.body.hasAttribute(MASK)).toBe(false);
    expect(replay.stop).not.toHaveBeenCalled();
  });

  it('skips the mask and the recording while document.body is gone', async () => {
    const replay = fakeReplay();
    automationsReplay = createAutomationsReplay(replay, true, '/posts');
    await vi.runAllTimersAsync();
    const body = document.body;
    body.remove();

    try {
      expect(() => automationsReplay?.update('/automations')).not.toThrow();
      await vi.runAllTimersAsync();
      expect(replay.stop).not.toHaveBeenCalled();

      expect(() => automationsReplay?.update('/posts')).not.toThrow();
      expect(() => automationsReplay?.dispose()).not.toThrow();
    } finally {
      document.documentElement.append(body);
    }
  });

  it('masks a body that appears before the deferred recording starts', async () => {
    const replay = fakeReplay();
    // The full recording's first snapshot must already see the mask
    let maskWhenRecordingStarted: string | null = null;
    replay.start.mockImplementation(() => {
      maskWhenRecordingStarted = document.body.getAttribute(MASK);
    });
    const body = document.body;
    body.remove();

    try {
      automationsReplay = createAutomationsReplay(replay, true, '/automations');
    } finally {
      document.documentElement.append(body);
    }
    expect(document.body.hasAttribute(MASK)).toBe(false);

    await vi.runAllTimersAsync();

    expect(replay.start).toHaveBeenCalledTimes(1);
    expect(maskWhenRecordingStarted).toBe('true');
  });

  it('masks and starts recording when the body returns after the deferred check', async () => {
    const replay = fakeReplay();
    const body = document.body;
    body.remove();

    try {
      automationsReplay = createAutomationsReplay(replay, true, '/automations');
      await vi.runAllTimersAsync();
      expect(replay.stop).not.toHaveBeenCalled();
    } finally {
      document.documentElement.append(body);
    }
    await vi.runAllTimersAsync();

    expect(document.body.getAttribute(MASK)).toBe('true');
    expect(replay.start).toHaveBeenCalledTimes(1);
  });

  it('stops watching for the body on dispose', async () => {
    const replay = fakeReplay();
    const body = document.body;
    body.remove();

    try {
      automationsReplay = createAutomationsReplay(replay, true, '/automations');
      await vi.runAllTimersAsync();
      automationsReplay.dispose();
    } finally {
      document.documentElement.append(body);
    }
    await vi.runAllTimersAsync();

    expect(document.body.hasAttribute(MASK)).toBe(false);
    expect(replay.stop).not.toHaveBeenCalled();
  });

  it.each([
    ['a member route', true, '/members/abc123'],
    ['an unsampled Automations route', false, '/automations'],
  ])('masks %s whose body appears before the deferred check', async (_, sampled, path) => {
    const body = document.body;
    body.remove();

    try {
      automationsReplay = createAutomationsReplay(fakeReplay(), sampled, path);
    } finally {
      document.documentElement.append(body);
    }
    expect(document.body.hasAttribute(MASK)).toBe(false);

    await vi.runAllTimersAsync();

    expect(document.body.getAttribute(MASK)).toBe('true');
  });
});
