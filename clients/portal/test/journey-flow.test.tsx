import App from '../src/app';
import { formSubmitHandler, planClickHandler } from '../src/data-attributes';
import setupGhostApi from '../src/utils/api';
import { member as FixtureMember, site as FixtureSite } from './utils/test-fixtures';
import { appRender, fireEvent, within } from './utils/test-utils';
import {
  TELEMETRY_PATH,
  requestsTo,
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
const CHECKOUT_PATH = '/members/api/create-stripe-checkout-session/';
const CHECKOUT_URL = 'https://checkout.stripe.com/c/pay/session';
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

const settled = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 50);
  });

function serve(routes: Routes = {}) {
  const answers: Routes = {
    '/members/api/integrity-token/': () => new Response('integrity-token'),
    '/members/api/send-magic-link/': () => json({ otc_ref: 'otc-ref' }, 201),
    '/members/api/verify-otc/': () => json({ redirectUrl: `${SITE_URL}/?action=signin` }),
    '/members/api/session/': () => new Response('identity'),
    '/members/api/session': () => new Response('identity'),
    [CHECKOUT_PATH]: () => json({ url: CHECKOUT_URL }),
    [TELEMETRY_PATH]: () => new Response(null, { status: 204 }),
    ...routes,
  };
  return vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const answer = answers[new URL(url).pathname];
    return answer ? answer() : json({});
  });
}

type Member = typeof FixtureMember.free | typeof FixtureMember.paid | null;

async function openPortal({
  site = FixtureSite.singleTier.basic,
  member = null,
  showPopup = true,
  reporting = true,
}: {
  site?: typeof FixtureSite.singleTier.basic;
  member?: Member;
  showPopup?: boolean;
  reporting?: boolean;
} = {}) {
  const api = setupGhostApi({ siteUrl: SITE_URL, apiUrl: '', apiKey: '' });
  api.member.customFields = vi.fn().mockResolvedValue([]);
  api.init = vi.fn().mockResolvedValue({ site: { ...site, url: `${SITE_URL}/` }, member });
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

  describe('sign up paid', () => {
    test('reports the steps up to Stripe and carries the journey in the return URLs', async () => {
      const fetchSpy = serve();
      const { portal } = await openPortal();

      fireEvent.click(portal.getByText('Monthly'));
      submitEmail(portal, 'Continue');

      await vi.waitFor(() => expect(locationAssign).toHaveBeenCalledWith(CHECKOUT_URL));
      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_up_paid:started',
        'sign_up_paid:submitted',
        'sign_up_paid:handed_off',
      ]);
      expect(new Set(steps.map((step) => step.traceId)).size).toBe(1);
      expect(steps[2]?.attributes['portal.journey.handoff']).toBe('stripe');
      const [checkout] = requestsTo(fetchSpy.mock.calls, CHECKOUT_PATH);
      const returning = `portal_journey=${steps[0]?.traceId}\\.sign_up_paid\\.portal\\.\\d{13}"`;
      expect(checkout?.body).toMatch(new RegExp(`stripe=success&${returning}`));
      expect(checkout?.body).toMatch(new RegExp(`stripe=cancel&${returning}`));
      for (const request of telemetryRequests(fetchSpy.mock.calls)) {
        expect(request.body).not.toContain(EMAIL);
        expect(request.body).not.toContain(NAME);
      }
    });

    test('hands off to a sign-in email when the email already has a subscription', async () => {
      const fetchSpy = serve({
        [CHECKOUT_PATH]: () =>
          json(
            {
              errors: [
                {
                  message: 'A subscription exists for this Member.',
                  type: 'NoPermissionError',
                  code: 'CANNOT_CHECKOUT_WITH_EXISTING_SUBSCRIPTION',
                },
              ],
            },
            403,
          ),
      });
      const { portal } = await openPortal();

      fireEvent.click(portal.getByText('Monthly'));
      submitEmail(portal, 'Continue');
      await portal.findByText(/Now check your email/i);

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_up_paid:started',
        'sign_up_paid:submitted',
        'sign_up_paid:handed_off',
      ]);
      expect(steps[2]?.attributes['portal.journey.handoff']).toBe('email');
    });

    test.each([
      ['success', 'success'],
      ['cancel', 'abandoned'],
    ])('continues the journey when the reader returns with stripe=%s', async (stripe, result) => {
      setLocation(`${SITE_URL}/?stripe=${stripe}&${returningAs('sign_up_paid')}`);
      const fetchSpy = serve();
      const replaceState = vi
        .spyOn(window.history, 'replaceState')
        .mockImplementation(() => undefined);
      await openPortal({ showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['sign_up_paid:returned', 'sign_up_paid:ended']);
      expect(steps.map((step) => step.traceId)).toEqual([TRACE_ID, TRACE_ID]);
      expect(steps[1]?.attributes['portal.journey.result']).toBe(result);
      expect(replaceState).toHaveBeenCalledWith({}, '', `/?stripe=${stripe}`);
    });

    test('reports one paid sign-up when the reader returns signed in by a sign-up link', async () => {
      setLocation(
        `${SITE_URL}/?stripe=success&${returningAs('sign_up_paid')}&action=signup&success=true`,
      );
      const fetchSpy = serve();
      await openPortal({ member: FixtureMember.paid, showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      await settled();

      expect(stepNames(sentSteps(fetchSpy.mock.calls))).toEqual([
        'sign_up_paid:returned',
        'sign_up_paid:ended',
      ]);
    });

    test('continues the journey on a welcome page', async () => {
      setLocation(`${SITE_URL}/welcome/?success=true&action=signup&${returningAs('sign_up_paid')}`);
      const fetchSpy = serve();
      await openPortal({ member: FixtureMember.paid, showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      await settled();
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['sign_up_paid:returned', 'sign_up_paid:ended']);
      expect(steps[1]?.traceId).toBe(TRACE_ID);
      expect(steps[1]?.attributes['portal.journey.result']).toBe('success');
    });

    test('reports a checkout started from a theme button', async () => {
      const fetchSpy = serve();
      const button = document.createElement('a');
      button.setAttribute('data-members-plan', 'monthly');

      await planClickHandler({
        event: { preventDefault: () => undefined },
        el: button,
        errorEl: null,
        siteUrl: SITE_URL,
        site: FixtureSite.singleTier.basic,
        member: null,
        clickHandler: () => undefined,
      });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'sign_up_paid:started',
        'sign_up_paid:submitted',
        'sign_up_paid:handed_off',
      ]);
      expect(steps[0]?.attributes['portal.journey.entry']).toBe('theme_button');
    });
  });

  describe('upgrade', () => {
    test('reports a free member choosing a paid plan', async () => {
      setLocation(`${SITE_URL}/#/portal/account/plans`);
      const fetchSpy = serve();
      const { portal } = await openPortal({ member: FixtureMember.free });

      fireEvent.click(await portal.findByText('Monthly'));
      fireEvent.click(await portal.findByRole('button', { name: 'Continue' }));

      await vi.waitFor(() => expect(locationAssign).toHaveBeenCalledWith(CHECKOUT_URL));
      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'upgrade:started',
        'upgrade:submitted',
        'upgrade:handed_off',
      ]);
      expect(steps[0]?.attributes['portal.journey.entry']).toBe('link');
      expect(steps[2]?.attributes['portal.journey.handoff']).toBe('stripe');
    });

    test('continues the journey when a member returns from Stripe', async () => {
      setLocation(`${SITE_URL}/?stripe=success&${returningAs('upgrade')}`);
      const fetchSpy = serve();
      await openPortal({ member: FixtureMember.free, showPopup: false });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(2));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual(['upgrade:returned', 'upgrade:ended']);
      expect(steps[1]?.traceId).toBe(TRACE_ID);
      expect(steps[1]?.attributes['portal.journey.result']).toBe('success');
    });
  });

  describe('change tier', () => {
    const subscriptionPath = `/members/api/subscriptions/${FixtureMember.paid.subscriptions[0]?.id}/`;

    async function changePlan(routes: Routes) {
      setLocation(`${SITE_URL}/#/portal/account/plans`);
      const fetchSpy = serve({
        '/members/api/member/': () => json(FixtureMember.paid),
        ...routes,
      });
      const { portal } = await openPortal({ member: FixtureMember.paid });

      fireEvent.click(await portal.findByRole('button', { name: 'Choose' }));
      fireEvent.click(await portal.findByRole('button', { name: 'Confirm' }));
      return fetchSpy;
    }

    test('reports a paid member changing plan without leaving the browser', async () => {
      const fetchSpy = await changePlan({ [subscriptionPath]: () => json({}) });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));
      const steps = sentSteps(fetchSpy.mock.calls);

      expect(stepNames(steps)).toEqual([
        'change_tier:started',
        'change_tier:submitted',
        'change_tier:ended',
      ]);
      expect(new Set(steps.map((step) => step.traceId)).size).toBe(1);
      expect(steps[2]?.attributes['portal.journey.result']).toBe('success');
    });

    test('names Ghost as the owner when the change fails on the server', async () => {
      const fetchSpy = await changePlan({
        [subscriptionPath]: () =>
          json({ errors: [{ message: 'Oops', type: 'InternalServerError' }] }, 500),
      });

      await vi.waitFor(() => expect(sentSteps(fetchSpy.mock.calls)).toHaveLength(3));

      expect(sentSteps(fetchSpy.mock.calls)[2]?.attributes).toMatchObject({
        'portal.journey.name': 'change_tier',
        'portal.journey.result': 'failure',
        'portal.journey.owner': 'ghost',
      });
    });
  });

  describe('trace context', () => {
    test('names the journey on every members API request made while it is open', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      const fetchSpy = serve();
      const { portal } = await openPortal();

      submitEmail(portal, 'Continue');
      await portal.findByText(/Now check your email/i);
      fireEvent.change(portal.getByLabelText(/Code/i), { target: { value: '123456' } });

      await vi.waitFor(() => expect(locationAssign).toHaveBeenCalled());
      const [started] = sentSteps(fetchSpy.mock.calls);
      const traceparent = `00-${started?.traceId}-${started?.spanId}-01`;

      expect(traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
      for (const path of ['integrity-token', 'send-magic-link', 'verify-otc']) {
        const [request] = requestsTo(fetchSpy.mock.calls, `/members/api/${path}/`);
        expect(request?.headers.get('traceparent')).toBe(traceparent);
        expect(request?.headers.get('tracestate')).toMatch(/^ghost=sign_in\.link\.\d{13}$/);
      }
    });

    test('names the journey on the requests a theme form and a theme button make', async () => {
      const fetchSpy = serve();
      const form = themeForm('signup');
      await formSubmitHandler({
        event: { preventDefault: () => undefined, target: form },
        form,
        siteUrl: SITE_URL,
        submitHandler: () => undefined,
      });
      const button = document.createElement('a');
      button.setAttribute('data-members-plan', 'monthly');
      await planClickHandler({
        event: { preventDefault: () => undefined },
        el: button,
        errorEl: null,
        siteUrl: SITE_URL,
        site: FixtureSite.singleTier.basic,
        member: null,
        clickHandler: () => undefined,
      });

      const [magicLink] = requestsTo(fetchSpy.mock.calls, '/members/api/send-magic-link/');
      const [checkout] = requestsTo(fetchSpy.mock.calls, CHECKOUT_PATH);

      expect(magicLink?.headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
      expect(checkout?.headers.get('traceparent')).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
      expect(checkout?.headers.get('traceparent')).not.toBe(magicLink?.headers.get('traceparent'));
    });

    test('leaves the header off requests to another origin', async () => {
      setLocation(`${SITE_URL}/#/portal/signin`);
      const fetchSpy = serve();
      const api = setupGhostApi({
        siteUrl: SITE_URL,
        apiUrl: 'https://admin.example.com/ghost/api/content',
        apiKey: 'key',
      });
      await openPortal();

      await api.site.newsletters().catch(() => undefined);
      await api.member.sessionData().catch(() => undefined);

      const [elsewhere] = requestsTo(fetchSpy.mock.calls, 'https://admin.example.com/');
      const [sameOrigin] = requestsTo(fetchSpy.mock.calls, '/members/api/member/');
      expect(elsewhere?.headers.has('traceparent')).toBe(false);
      expect(sameOrigin?.headers.has('traceparent')).toBe(true);
    });

    test('leaves the header off when no journey is open', async () => {
      const fetchSpy = serve();
      const api = setupGhostApi({ siteUrl: SITE_URL, apiUrl: '', apiKey: '' });

      await api.member.sessionData().catch(() => undefined);

      const [request] = requestsTo(fetchSpy.mock.calls, '/members/api/member/');
      expect(request?.headers.has('traceparent')).toBe(false);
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
    const [magicLink] = requestsTo(fetchSpy.mock.calls, '/members/api/send-magic-link/');
    expect(magicLink?.headers.has('traceparent')).toBe(false);
  });
});
