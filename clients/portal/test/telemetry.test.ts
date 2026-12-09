import { journey } from '../src/telemetry';
import {
  TELEMETRY_PATH,
  pageBecomesHidden,
  sentSteps,
  stepNames,
  telemetryRequests,
  withTelemetry,
  withoutTelemetry,
} from './utils/telemetry';

describe('journey telemetry', () => {
  afterEach(async () => {
    await withoutTelemetry();
    vi.restoreAllMocks();
  });

  test('sends each step as an OTLP log record to the configured path', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}'));
    withTelemetry();

    journey.start('sign_in');
    journey.submit('sign_in');
    journey.handOff('sign_in', 'email');
    journey.end('sign_in', { result: 'success' });

    await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(4));
    const steps = sentSteps(fetchSpy.mock.calls);

    expect(stepNames(steps)).toEqual([
      'sign_in:started',
      'sign_in:submitted',
      'sign_in:handed_off',
      'sign_in:ended',
    ]);
    for (const step of steps) {
      expect(step.url).toBe(`${window.location.origin}${TELEMETRY_PATH}`);
      expect(step.eventName).toBe('portal.journey.step');
      expect(step.resource).toMatchObject({ 'service.name': 'portal', 'service.version': '9.9.9' });
      expect(step.traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(step.spanId).toMatch(/^[0-9a-f]{16}$/);
      expect(step.traceId).toBe(steps[0]?.traceId);
      expect(step.spanId).toBe(steps[0]?.spanId);
      expect(step.attributes['portal.journey.entry']).toBe('portal');
      expect(step.attributes['portal.journey.duration_ms']).toBeGreaterThanOrEqual(0);
    }
    expect(steps[2]?.attributes['portal.journey.handoff']).toBe('email');
    expect(steps[3]?.attributes['portal.journey.result']).toBe('success');
  });

  test.each([
    ['/.ghost/telemetry/v1/logs', 'https://example.com/blog/'],
    ['.ghost/telemetry/v1/logs', 'https://example.com/blog'],
    ['https://example.com/blog/.ghost/telemetry/v1/logs', 'https://example.com/blog/'],
  ])('sends to %s under a site served from a subdirectory', async (path, siteUrl) => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    withTelemetry({ path, siteUrl });

    journey.start('sign_in');
    journey.leave();

    await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));

    expect(sentSteps(fetchSpy.mock.calls)[0]?.url).toBe(
      'https://example.com/blog/.ghost/telemetry/v1/logs',
    );
  });

  test('reports who owns a failure and its code', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}'));
    withTelemetry();

    journey.submit('sign_in', 'theme_form');
    journey.fail('sign_in', { code: 'INVALID_OTC', message: 'Invalid verification code.' });

    await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
    const ended = sentSteps(fetchSpy.mock.calls)[2];

    expect(ended?.attributes).toMatchObject({
      'portal.journey.step': 'ended',
      'portal.journey.result': 'failure',
      'portal.journey.owner': 'buyer',
      'portal.journey.entry': 'theme_form',
      'error.type': 'INVALID_OTC',
    });
    expect(JSON.stringify(ended)).not.toContain('Invalid verification code');
  });

  test('ends a journey as abandoned when the reader leaves before submitting', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}'));
    withTelemetry();

    journey.start('sign_up_free', { couldBe: ['sign_up_paid'] });
    journey.leave();

    await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
    const steps = sentSteps(fetchSpy.mock.calls);

    expect(stepNames(steps)).toEqual(['sign_up_free:started', 'sign_up_free:ended']);
    expect(steps[1]?.attributes['portal.journey.result']).toBe('abandoned');
  });

  test('names a sign-up by the plan the reader submits', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}'));
    withTelemetry();

    journey.start('sign_up_free', { couldBe: ['sign_up_paid'] });
    journey.submit('sign_up_paid');
    journey.handOff('sign_up_paid', 'stripe');

    await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));

    expect(stepNames(sentSteps(fetchSpy.mock.calls))).toEqual([
      'sign_up_paid:started',
      'sign_up_paid:submitted',
      'sign_up_paid:handed_off',
    ]);
  });

  test('sends what is waiting when the page is hidden', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}'));
    withTelemetry();

    journey.start('sign_in');
    expect(telemetryRequests(fetchSpy.mock.calls)).toHaveLength(0);
    pageBecomesHidden();

    await vi.waitFor(() =>
      expect(stepNames(sentSteps(fetchSpy.mock.calls))).toEqual(['sign_in:started']),
    );
  });

  test('sends what is pending when it is closed, and nothing afterwards', async () => {
    const fetchSpy = vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    withTelemetry();
    journey.start('sign_in');

    await withoutTelemetry();

    expect(stepNames(sentSteps(fetchSpy.mock.calls))).toEqual(['sign_in:started']);
    journey.start('sign_in');
    pageBecomesHidden();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1200);
    });
    expect(telemetryRequests(fetchSpy.mock.calls)).toHaveLength(1);
  });

  test('sends nothing when no telemetry path is configured', async () => {
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(new Response('{}'));
    withoutTelemetry();

    journey.start('sign_in');
    journey.submit('sign_in');
    journey.end('sign_in', { result: 'success' });
    pageBecomesHidden();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(journey.traceHeaders(`${window.location.origin}/members/api/member/`)).toEqual({});
  });

  test('keeps a failing telemetry path away from Portal', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'log'),
    ];
    const fetchSpy = vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    withTelemetry();

    expect(() => {
      journey.start('sign_in');
      journey.submit('sign_in');
      journey.end('sign_in', { result: 'success' });
    }).not.toThrow();

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
    await withoutTelemetry();
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
