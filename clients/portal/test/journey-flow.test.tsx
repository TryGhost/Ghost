import App from '../src/app';
import { formSubmitHandler } from '../src/data-attributes';
import setupGhostApi from '../src/utils/api';
import { site as FixtureSite } from './utils/test-fixtures';
import { appRender, fireEvent, within } from './utils/test-utils';
import {
  TELEMETRY_PATH,
  sentSteps,
  stepNames,
  telemetryRequests,
  withTelemetry,
  withoutTelemetry,
} from './utils/telemetry';

const SITE_URL = 'https://portal.localhost';
const EMAIL = 'jamie@example.com';
const NAME = 'Jamie Larsen';
const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const realLocation = window.location;
const locationAssign = vi.fn<(url: string) => void>();

type Routes = Record<string, () => Response | Promise<Response>>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const refusal = (message: string, type: string, code?: string) =>
  json({ errors: [{ message, type, code }] }, 400);

function setLocation(url: string) {
  const location = Object.assign(new URL(url), { assign: locationAssign });
  Object.defineProperty(window, 'location', { value: location, writable: true });
}

const returningAs = (name: string, entry = 'portal', startedAt = Date.now() - 90_000) =>
  `portal_journey=${TRACE_ID}.${name}.${entry}.${startedAt}`;

function serve(routes: Routes = {}) {
  const answers: Routes = {
    '/members/api/integrity-token/': () => new Response('integrity-token'),
    '/members/api/send-magic-link/': () => json({ otc_ref: 'otc-ref' }, 201),
    '/members/api/verify-otc/': () => json({ redirectUrl: `${SITE_URL}/?action=signin` }),
    [TELEMETRY_PATH]: () => new Response(null, { status: 204 }),
    ...routes,
  };
  return vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const answer = answers[new URL(url).pathname];
    return answer ? answer() : json({});
  });
}

async function openPortal({
  site = FixtureSite.singleTier.basic,
  showPopup = true,
  reporting = true,
} = {}) {
  const api = setupGhostApi({ siteUrl: SITE_URL, apiUrl: '', apiKey: '' });
  api.member.customFields = vi.fn().mockResolvedValue([]);
  api.init = vi.fn().mockResolvedValue({ site: { ...site, url: `${SITE_URL}/` }, member: null });
  const utils = appRender(
    <App
      api={api}
      showPopup={showPopup}
      siteUrl={SITE_URL}
      telemetry={reporting ? TELEMETRY_PATH : undefined}
    />,
  );
  await utils.findByTitle(/portal-trigger/i);
  const frame = await utils.findByTitle(/portal-popup/i).catch(() => null);
  if (showPopup && !(frame instanceof HTMLIFrameElement && frame.contentDocument)) {
    throw new Error('Portal must render in an accessible iframe');
  }
  return {
    ...utils,
    portal:
      frame instanceof HTMLIFrameElement && frame.contentDocument
        ? within(frame.contentDocument.body)
        : within(document.body),
  };
}

function submitEmail(portal: Awaited<ReturnType<typeof openPortal>>['portal'], button: string) {
  const name = portal.queryByLabelText(/name/i);
  if (name) {
    fireEvent.change(name, { target: { value: NAME } });
  }
  fireEvent.change(portal.getByLabelText(/email/i), { target: { value: EMAIL } });
  fireEvent.click(portal.getByRole('button', { name: button }));
}

function themeForm(membersForm: string) {
  const form = document.createElement('form');
  form.setAttribute('data-members-form', membersForm);
  const email = document.createElement('input');
  email.setAttribute('data-members-email', '');
  email.value = EMAIL;
  form.append(email);
  return form;
}

describe('Journey telemetry', () => {
  beforeEach(() => {
    locationAssign.mockReset();
    setLocation(`${SITE_URL}/`);
    withTelemetry();
  });

  afterEach(async () => {
    await withoutTelemetry();
    Object.defineProperty(window, 'location', { value: realLocation, writable: true });
    vi.restoreAllMocks();
  });

  describe('sign in', () => {
    test('reports a sign-in by one-time code up to the redirect, which carries the journey', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      const fetchSpy = serve();
      const { portal } = await openPortal();

      submitEmail(portal, 'Continue');
      await portal.findByText(/Now check your email/i);
      fireEvent.change(portal.getByLabelText(/Code/i), { target: { value: '123456' } });

      await vi.waitFor(() => expect(locationAssign).toHaveBeenCalled());
      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_in:started',
        'sign_in:submitted',
        'sign_in:handed_off',
      ]);
      expect(new Set(steps.map((step) => step.traceId)).size).toBe(1);
      expect(steps[0]?.url).toBe(`${SITE_URL}/.ghost/telemetry/v1/logs`);
      expect(steps[0]?.attributes['portal.journey.entry']).toBe('link');
      expect(steps[2]?.attributes['portal.journey.handoff']).toBe('email');
      expect(locationAssign).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(
            `action=signin&portal_journey=${steps[0]?.traceId}\\.sign_in\\.link\\.\\d{13}$`,
          ),
        ),
      );
      for (const request of telemetryRequests(fetchSpy.mock.calls)) {
        expect(request.body).not.toContain(EMAIL);
        expect(request.body).not.toContain('portal.localhost');
      }
    });

    test('names the buyer as the owner when no member has that email', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      const fetchSpy = serve({
        '/members/api/send-magic-link/': () =>
          refusal('No member exists with this e-mail address.', 'BadRequestError'),
      });
      const { portal } = await openPortal();

      submitEmail(portal, 'Continue');

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const ended = sentSteps(fetchSpy.mock.calls)[2];

      expect(ended?.attributes).toMatchObject({
        'portal.journey.name': 'sign_in',
        'portal.journey.step': 'ended',
        'portal.journey.result': 'failure',
        'portal.journey.owner': 'buyer',
        'error.type': 'BadRequestError',
      });
      expect(JSON.stringify(ended)).not.toContain('No member exists');
    });

    test('names the network as the owner when the request never arrives', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      const fetchSpy = serve({
        '/members/api/send-magic-link/': () => Promise.reject(new TypeError('Failed to fetch')),
      });
      const { portal } = await openPortal();

      submitEmail(portal, 'Continue');

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));

      expect(sentSteps(fetchSpy.mock.calls)[2]?.attributes).toMatchObject({
        'portal.journey.result': 'failure',
        'portal.journey.owner': 'network',
        'error.type': 'TypeError',
      });
    });

    test('keeps the journey open after a wrong code, so the next code continues it', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      let attempts = 0;
      const fetchSpy = serve({
        '/members/api/verify-otc/': () => {
          attempts += 1;
          return attempts === 1
            ? refusal('Invalid verification code.', 'BadRequestError', 'INVALID_OTC')
            : json({ redirectUrl: `${SITE_URL}/?action=signin` });
        },
      });
      const { portal } = await openPortal();

      submitEmail(portal, 'Continue');
      await portal.findByText(/Now check your email/i);
      fireEvent.change(portal.getByLabelText(/Code/i), { target: { value: '123456' } });
      await vi.waitFor(() => expect(attempts).toBe(1));
      await portal.findByText(/Failed to verify code|Invalid verification code/i);
      fireEvent.change(portal.getByLabelText(/Code/i), { target: { value: '654321' } });

      await vi.waitFor(() => expect(locationAssign).toHaveBeenCalled());
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_in:started',
        'sign_in:submitted',
        'sign_in:handed_off',
      ]);
      expect(locationAssign).toHaveBeenCalledWith(
        expect.stringMatching(
          new RegExp(
            `action=signin&portal_journey=${steps[0]?.traceId}\\.sign_in\\.link\\.\\d{13}$`,
          ),
        ),
      );
    });

    test('ends the journey as abandoned when the reader closes Portal', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      const fetchSpy = serve();
      const { portal } = await openPortal();

      fireEvent.click(portal.getByTestId('close-popup'));

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['sign_in:started', 'sign_in:ended']);
      expect(steps[1]?.attributes['portal.journey.result']).toBe('abandoned');
    });

    test('ends the journey the reader started when they return from the email', async () => {
      setLocation(
        `${SITE_URL}/?action=signin&success=true&${returningAs('sign_in', 'theme_form')}`,
      );
      const fetchSpy = serve();
      const replaceState = vi
        .spyOn(window.history, 'replaceState')
        .mockImplementation(() => undefined);
      await openPortal({ showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['sign_in:returned', 'sign_in:ended']);
      expect(steps.map((step) => step.traceId)).toEqual([TRACE_ID, TRACE_ID]);
      expect(steps[1]?.attributes).toMatchObject({
        'portal.journey.result': 'success',
        'portal.journey.entry': 'theme_form',
      });
      for (const step of steps) {
        expect(step.attributes['portal.journey.duration_ms']).toBeGreaterThanOrEqual(90_000);
        expect(step.attributes['portal.journey.duration_ms']).toBeLessThan(150_000);
      }
      expect(replaceState).toHaveBeenCalledWith({}, '', '/?action=signin&success=true');
    });

    test.each([
      ['no journey', ''],
      ['an unknown journey', `&${returningAs('constructor')}`],
      ['a journey that never leaves the page', `&${returningAs('change_tier')}`],
      ['an unknown entry', `&${returningAs('sign_in', 'email')}`],
      ['a malformed id', '&portal_journey=0af7.sign_in.portal.1796750000000'],
      ['no start time', `&portal_journey=${TRACE_ID}.sign_in.portal`],
      ['a start time that is not a number', `&portal_journey=${TRACE_ID}.sign_in.portal.12ab`],
      ['only an id', `&portal_journey=${TRACE_ID}`],
    ])('reports nothing for a return that names %s', async (_, parameter) => {
      setLocation(`${SITE_URL}/?action=signin&success=true${parameter}`);
      const fetchSpy = serve();
      await openPortal({ showPopup: false });

      await withoutTelemetry();

      expect(telemetryRequests(fetchSpy.mock.calls)).toHaveLength(0);
    });

    test.each([
      ['in the future', 60_000],
      ['over seven days ago', -8 * 24 * 60 * 60 * 1000],
    ])('leaves the duration out when the journey started %s', async (_, offset) => {
      const parameter = returningAs('sign_in', 'portal', Date.now() + offset);
      setLocation(`${SITE_URL}/?action=signin&success=true&${parameter}`);
      const fetchSpy = serve();
      await openPortal({ showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['sign_in:returned', 'sign_in:ended']);
      for (const step of steps) {
        expect(step.attributes).not.toHaveProperty(['portal.journey.duration_ms']);
      }
    });

    test('names the buyer as the owner of an expired sign-in link', async () => {
      setLocation(
        `${SITE_URL}/?action=signin&success=false&errorCode=TOKEN_EXPIRED&${returningAs('sign_in')}`,
      );
      const fetchSpy = serve();
      await openPortal({ showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));

      expect(sentSteps(fetchSpy.mock.calls)[1]?.traceId).toBe(TRACE_ID);
      expect(sentSteps(fetchSpy.mock.calls)[1]?.attributes).toMatchObject({
        'portal.journey.step': 'ended',
        'portal.journey.result': 'failure',
        'portal.journey.owner': 'buyer',
        'error.type': 'TOKEN_EXPIRED',
      });
    });

    test('reports a sign-in from a theme form', async () => {
      const fetchSpy = serve();
      const form = themeForm('signin');

      await formSubmitHandler({
        event: { preventDefault: () => undefined, target: form },
        form,
        siteUrl: SITE_URL,
        submitHandler: () => undefined,
      });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_in:started',
        'sign_in:submitted',
        'sign_in:handed_off',
      ]);
      expect(steps[0]?.attributes['portal.journey.entry']).toBe('theme_form');
    });
  });

  describe('sign up free', () => {
    test('reports the steps up to the confirmation email', async () => {
      const fetchSpy = serve();
      const { portal } = await openPortal({ site: FixtureSite.singleTier.onlyFreePlan });

      submitEmail(portal, 'Sign up');
      await portal.findByText(/Now check your email/i);

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_up_free:started',
        'sign_up_free:submitted',
        'sign_up_free:handed_off',
      ]);
      expect(new Set(steps.map((step) => step.traceId)).size).toBe(1);
      expect(steps[0]?.attributes['portal.journey.entry']).toBe('portal');
      for (const request of telemetryRequests(fetchSpy.mock.calls)) {
        expect(request.body).not.toContain(EMAIL);
        expect(request.body).not.toContain(NAME);
      }
    });

    test('names the site as the owner when it is invite-only', async () => {
      const fetchSpy = serve({
        '/members/api/send-magic-link/': () =>
          refusal('This site is invite-only, contact the owner for access.', 'BadRequestError'),
      });
      const form = themeForm('signup');

      await formSubmitHandler({
        event: { preventDefault: () => undefined, target: form },
        form,
        siteUrl: SITE_URL,
        submitHandler: () => undefined,
      });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));

      expect(sentSteps(fetchSpy.mock.calls)[2]?.attributes).toMatchObject({
        'portal.journey.name': 'sign_up_free',
        'portal.journey.entry': 'theme_form',
        'portal.journey.result': 'failure',
        'portal.journey.owner': 'site',
      });
    });

    test('reports the result when the reader returns from the confirmation email', async () => {
      setLocation(`${SITE_URL}/?action=signup&success=true&${returningAs('sign_up_free')}`);
      const fetchSpy = serve();
      await openPortal({ showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['sign_up_free:returned', 'sign_up_free:ended']);
      expect(steps[1]?.traceId).toBe(TRACE_ID);
      expect(steps[1]?.attributes['portal.journey.result']).toBe('success');
    });
  });

  test('sends what is pending when Portal is removed from the page, and nothing afterwards', async () => {
    setLocation(`${SITE_URL}/#/portal/signin`);
    const fetchSpy = serve();
    const { unmount } = await openPortal();

    unmount();

    await vi.waitFor(() =>
      expect(stepNames(sentSteps(fetchSpy.mock.calls))).toEqual(['sign_in:started']),
    );
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1200);
    });
    expect(telemetryRequests(fetchSpy.mock.calls)).toHaveLength(1);
  });

  test('sends nothing when the site names no telemetry path', async () => {
    setLocation(`${SITE_URL}/#/portal/signin`);
    const fetchSpy = serve();
    const { portal } = await openPortal({ reporting: false });

    submitEmail(portal, 'Continue');
    await portal.findByText(/Now check your email/i);
    fireEvent.click(portal.getByTestId('close-popup'));

    expect(telemetryRequests(fetchSpy.mock.calls)).toHaveLength(0);
  });
});
