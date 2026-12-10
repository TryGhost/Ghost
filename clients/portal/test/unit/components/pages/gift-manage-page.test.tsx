import { fireEvent, render, waitFor } from '../../../utils/test-utils';
import GiftManagePage, { type OpenGift } from '../../../../src/components/pages/gift-manage-page';
import { testSite } from '../../../../src/utils/fixtures';

const scheduledGift: OpenGift = {
  id: 'gift_1',
  state: 'scheduled',
  supports_send_now: true,
  tier_name: 'Supporter',
  cadence: 'year',
  duration: 1,
  buyer_name: 'Buyer',
  recipient_name: 'Recipient',
  recipient_email: 'recipient@example.com',
  delivery_date: '2026-12-24',
  today: '2026-12-07',
  max_delivery_date: '2027-12-01',
  status: 'purchased',
  sent_at: null,
  link: null,
  expires_at: '2027-12-24T10:59:59.000Z',
};

function setup({ gift, timezone }: { gift: OpenGift; timezone: string }) {
  const updateDelivery = vi.fn();
  const utils = render(<GiftManagePage />, {
    overrideContext: {
      site: { ...testSite, timezone },
      page: 'giftManage',
      pageData: { id: gift.id, key: 'signed-key', gift },
      api: { gift: { updateDelivery } },
    },
  });
  const dateLabel = () =>
    utils.container.querySelector('.gh-portal-datepicker-min-label')?.textContent ?? null;
  const subtitle = () =>
    utils.container.querySelector('.gh-portal-gift-checkout-subtitle')?.textContent ?? null;

  return { ...utils, updateDelivery, dateLabel, subtitle };
}

// A delivery day is a calendar day, so it reads the same wherever the browser
// is. Each block runs with the browser (the test runner) in another timezone,
// from twelve hours behind UTC to fourteen ahead.
const runnerTimeZones = [
  'UTC',
  'Pacific/Kiritimati',
  'Pacific/Auckland',
  'Pacific/Honolulu',
  'Etc/GMT+12',
];

// Node applies a new TZ to the dates made after it is set.
const env = process.env as { TZ?: string };

describe.each(runnerTimeZones)('GiftManagePage with the browser in %s', (runnerTimeZone) => {
  let previousTimeZone: string | undefined;

  beforeAll(() => {
    previousTimeZone = env.TZ;
    env.TZ = runnerTimeZone;
  });

  afterAll(() => {
    if (previousTimeZone === undefined) {
      delete env.TZ;
    } else {
      env.TZ = previousTimeZone;
    }
  });

  test('runs in that timezone', () => {
    const offsets: Record<string, number> = {
      UTC: 0,
      'Pacific/Kiritimati': -840,
      'Pacific/Auckland': -780,
      'Pacific/Honolulu': 600,
      'Etc/GMT+12': 720,
    };
    expect(new Date(2026, 11, 24).getTimezoneOffset()).toBe(offsets[runnerTimeZone]);
  });

  test.each(['Pacific/Auckland', 'Pacific/Fiji', 'Pacific/Honolulu', 'Europe/London'])(
    'shows the delivery day as checkout does on a site in %s',
    (timezone) => {
      const { dateLabel } = setup({ gift: scheduledGift, timezone });

      expect(dateLabel()).toBe('24 Dec 2026');
    },
  );

  test.each(['Pacific/Auckland', 'Europe/London'])(
    'names the new day after a save on a site in %s',
    async (timezone) => {
      const { container, getByRole, updateDelivery, subtitle } = setup({
        gift: scheduledGift,
        timezone,
      });
      updateDelivery.mockResolvedValue({
        gifts: [{ ...scheduledGift, delivery_date: '2026-12-26' }],
      });

      const dateInput = container.querySelector('#gift-delivery-date') as HTMLInputElement;
      fireEvent.change(dateInput, { target: { value: '2026-12-26' } });
      fireEvent.click(getByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(subtitle()).toBe("We'll email it to recipient@example.com on 26 Dec 2026.");
      });
      expect(updateDelivery).toHaveBeenCalledWith({
        id: 'gift_1',
        key: 'signed-key',
        changes: { delivery_date: '2026-12-26' },
      });
    },
  );

  test('shows the day a sent gift went out, written the same way', () => {
    const sentAt = '2026-12-20T12:00:00.000Z';
    const { subtitle } = setup({
      gift: {
        ...scheduledGift,
        state: 'sent',
        delivery_date: null,
        sent_at: sentAt,
        link: 'https://example.com/gift/token',
      },
      timezone: 'Pacific/Auckland',
    });

    // An instant, so the day is the browser's own day for it.
    const sentDay = new Date(sentAt).getDate();
    expect(subtitle()).toBe(`We emailed it to recipient@example.com on ${sentDay} Dec 2026.`);
  });
});

describe('GiftManagePage date limit', () => {
  test('refuses a day after the last one Ghost allows, without saving', () => {
    const { container, getByRole, getByText, updateDelivery } = setup({
      gift: scheduledGift,
      timezone: 'Europe/London',
    });
    const dateInput = container.querySelector('#gift-delivery-date') as HTMLInputElement;
    expect(dateInput).toHaveAttribute('max', '2027-12-01');

    fireEvent.change(dateInput, { target: { value: '2027-12-02' } });
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(getByText('Choose a date within a year of your purchase')).toBeInTheDocument();
    expect(updateDelivery).not.toHaveBeenCalled();
  });
});

describe('GiftManagePage when a save fails', () => {
  const notChangeable = () =>
    Object.assign(new Error('This gift can no longer be changed.'), {
      code: 'GIFT_NOT_CHANGEABLE',
      property: null,
    });

  const toast = (message: string) => ({
    action: 'updateDelivery:failed',
    status: 'error',
    message,
  });

  function setupEdited() {
    const utils = setup({ gift: scheduledGift, timezone: 'Europe/London' });
    const emailInput = utils.getByLabelText("Recipient's email");
    fireEvent.change(emailInput, { target: { value: 'new@example.com' } });

    return { ...utils, emailInput };
  }

  test('retires the form when a save is no longer possible', async () => {
    const { findByRole, getByRole, queryByLabelText, queryByRole, updateDelivery } = setupEdited();
    updateDelivery.mockRejectedValue(notChangeable());

    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(
      await findByRole('heading', { name: 'This gift can no longer be changed' }),
    ).toBeInTheDocument();
    expect(queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(queryByLabelText("Recipient's email")).not.toBeInTheDocument();
    expect(updateDelivery).toHaveBeenCalledTimes(1);
  });

  test('offers a retry after any other failure, which can then succeed', async () => {
    const { emailInput, findByRole, getByRole, mockDoActionFn, subtitle, updateDelivery } =
      setupEdited();
    updateDelivery.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce({
      gifts: [{ ...scheduledGift, recipient_email: 'new@example.com' }],
    });

    fireEvent.click(getByRole('button', { name: 'Save' }));

    const retry = await findByRole('button', { name: 'Retry' });
    expect(mockDoActionFn).toHaveBeenCalledExactlyOnceWith(
      'showPopupNotification',
      toast('Failed to update delivery details'),
    );
    expect(emailInput).toHaveValue('new@example.com');

    fireEvent.click(retry);

    await waitFor(() => {
      expect(subtitle()).toBe("We'll email it to new@example.com on 24 Dec 2026.");
    });
    expect(updateDelivery).toHaveBeenCalledTimes(2);
  });

  test('says nothing about a failed save once the buyer has opened another link', async () => {
    const hash = '#/portal/gift/manage/gift_1/signed-key';
    window.location.hash = hash;
    let failSave: (error: Error) => void = () => {};
    const updateDelivery = vi.fn(
      () =>
        new Promise((_, reject) => {
          failSave = reject;
        }),
    );
    const { findByRole, getByLabelText, getByRole, mockDoActionFn } = render(<GiftManagePage />, {
      overrideContext: {
        site: { ...testSite, timezone: 'Europe/London' },
        page: 'giftManage',
        pageData: { id: scheduledGift.id, key: 'signed-key', hash, gift: scheduledGift },
        api: { gift: { updateDelivery } },
      },
    });
    fireEvent.change(getByLabelText("Recipient's email"), {
      target: { value: 'new@example.com' },
    });

    try {
      fireEvent.click(getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(updateDelivery).toHaveBeenCalled());
      window.location.hash = '#/portal/gift/manage/gift_2/other-key';
      failSave(new Error('Failed to fetch'));

      await findByRole('button', { name: 'Retry' });
      expect(mockDoActionFn).not.toHaveBeenCalledWith('showPopupNotification', expect.anything());
    } finally {
      window.location.hash = '';
    }
  });

  test('drops the retry when the gift can no longer be changed by then', async () => {
    const { findByRole, getByRole, queryByRole, updateDelivery } = setupEdited();
    updateDelivery
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockRejectedValueOnce(notChangeable());

    fireEvent.click(getByRole('button', { name: 'Save' }));
    fireEvent.click(await findByRole('button', { name: 'Retry' }));

    expect(
      await findByRole('heading', { name: 'This gift can no longer be changed' }),
    ).toBeInTheDocument();
    expect(queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(updateDelivery).toHaveBeenCalledTimes(2);
  });
});

describe('GiftManagePage when the gift ends as it is saved', () => {
  test('says so, and keeps the gift card it was showing', async () => {
    const { findByText, getByRole, getByTestId, updateDelivery } = setup({
      gift: scheduledGift,
      timezone: 'Europe/London',
    });
    const card = getByTestId('gift-card-duration').closest('.gh-portal-gift-checkout-card-stack');
    const shown = card?.textContent;
    expect(shown).toContain('Supporter');
    expect(shown).toContain('1 year');
    // A finished gift comes back with only its state and status.
    updateDelivery.mockResolvedValue({ gifts: [{ state: 'closed', status: 'redeemed' }] });

    fireEvent.change(document.querySelector('#gift-delivery-date') as HTMLInputElement, {
      target: { value: '2026-12-26' },
    });
    fireEvent.click(getByRole('button', { name: 'Save' }));

    expect(await findByText('This gift can no longer be changed')).toBeInTheDocument();
    expect(
      getByTestId('gift-card-duration').closest('.gh-portal-gift-checkout-card-stack')?.textContent,
    ).toBe(shown);
  });
});

test('marks a date change as immediate only when the buyer clicks Send now', async () => {
  const { container, getByRole, updateDelivery } = setup({
    gift: scheduledGift,
    timezone: 'Europe/London',
  });
  updateDelivery.mockResolvedValue({ gifts: [{ ...scheduledGift, state: 'sending' }] });
  const dateInput = container.querySelector('#gift-delivery-date') as HTMLInputElement;
  fireEvent.change(dateInput, { target: { value: scheduledGift.today } });
  fireEvent.click(getByRole('button', { name: 'Send now' }));

  await waitFor(() =>
    expect(updateDelivery).toHaveBeenCalledWith({
      id: 'gift_1',
      key: 'signed-key',
      changes: { delivery_date: scheduledGift.today, send_now: true },
    }),
  );
});

test('leaves Copy available and explains manual copying when clipboard access fails', async () => {
  const { findByRole, getByRole, queryByRole } = setup({
    gift: { ...scheduledGift, state: 'bounced', link: 'https://example.com/gift/token' },
    timezone: 'Europe/London',
  });
  fireEvent.click(getByRole('button', { name: 'Copy' }));

  expect(await findByRole('status')).toHaveTextContent(
    'Could not copy the gift link. Select and copy the link manually.',
  );
  expect(queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
  expect(getByRole('button', { name: 'Copy' })).toBeEnabled();
});

test('does not send a date change to a Core that has no explicit send-now support', async () => {
  const { container, getByRole, findByText, updateDelivery } = setup({
    gift: { ...scheduledGift, supports_send_now: undefined },
    timezone: 'Europe/London',
  });
  const dateInput = container.querySelector('#gift-delivery-date') as HTMLInputElement;
  fireEvent.change(dateInput, { target: { value: '2026-12-26' } });
  fireEvent.click(getByRole('button', { name: 'Save' }));
  expect(
    await findByText('The site does not support changing the delivery date yet.'),
  ).toBeInTheDocument();
  expect(updateDelivery).not.toHaveBeenCalled();
});

test('still saves an email-only change on older Core', async () => {
  const { getByLabelText, getByRole, updateDelivery } = setup({
    gift: { ...scheduledGift, supports_send_now: undefined },
    timezone: 'Europe/London',
  });
  updateDelivery.mockResolvedValue({ gifts: [] });
  fireEvent.change(getByLabelText("Recipient's email"), { target: { value: 'new@example.com' } });
  fireEvent.click(getByRole('button', { name: 'Save' }));

  await waitFor(() =>
    expect(updateDelivery).toHaveBeenCalledWith({
      id: 'gift_1',
      key: 'signed-key',
      changes: { recipient_email: 'new@example.com' },
    }),
  );
});
