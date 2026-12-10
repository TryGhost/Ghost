import { useContext, useState } from 'react';
import type { ReactNode } from 'react';
import Interpolate from '@doist/react-interpolate';
import AppContext from '../../app-context';
import ActionButton from '../common/action-button';
import CloseButton from '../common/close-button';
import DatePicker from '../common/date-picker';
import GiftCard from '../common/gift-card';
import InputField from '../common/input-field';
import copyTextToClipboard from '../../utils/copy-to-clipboard';
import { getDateString, parseDateValue } from '../../utils/date-time';
import { getGiftDurationLabel } from '../../utils/gift-redemption-notification';
import { t } from '../../utils/i18n';
import useCardTilt from '../../utils/use-card-tilt';
import * as Validator from '../../utils/validator';

// The buyer's "Gift delivery details" page, opened from the private
// link in their receipt. It reuses checkout as it is: the delivery step cut
// down to the two details that can still change (recipient's email and
// delivery date) with the gift card beside them and one Save, then the gift
// success page the buyer saw after paying, naming the new address and date.
// Once the email has gone, the link opens that success page's sent version.
// A gift that is redeemed, expired or refunded has nothing left to change.

type FinishedGift =
  | { state: 'closed'; status: 'redeemed' | 'consumed' | 'expired' | 'refunded' }
  | { state: 'with_buyer'; status: 'purchased' };

export interface OpenGift {
  id: string;
  state: 'scheduled' | 'sending' | 'sent' | 'bounced' | 'failed';
  status: 'purchased';
  tier_name: string;
  cadence: 'month' | 'year';
  duration: number;
  buyer_name: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  delivery_date: string | null;
  today: string;
  max_delivery_date: string;
  supports_send_now?: boolean | undefined;
  sent_at: string | null;
  link: string | null;
  expires_at: string | null;
}

type BuyerGift = OpenGift | FinishedGift;
type DisplayedGift = Omit<OpenGift, 'state' | 'status'> & Pick<BuyerGift, 'state' | 'status'>;
type DeliveryChanges = { recipient_email?: string; delivery_date?: string; send_now?: true };
type FieldErrors = { email?: string | undefined; date?: string | undefined };

interface GiftManageContext {
  brandColor: string;
  site: { icon?: string; title?: string } | null;
  pageData?: { id?: string; key?: string; hash?: string; gift?: OpenGift | null };
  api?: {
    gift: {
      updateDelivery(input: {
        id: string;
        key: string;
        changes: DeliveryChanges;
      }): Promise<{ gifts: [BuyerGift] }>;
    };
  };
  doAction(action: string, data: unknown): unknown;
}

export const GiftManageStyle = `
.gh-portal-content.giftManage .gh-portal-gift-checkout-subtitle strong {
    color: var(--grey0);
    font-weight: 600;
}

/* The gift link shortens with an ellipsis instead of widening the column on
   a phone: the row doesn't take its width from the full address. */
.gh-portal-content.giftManage .gh-portal-gift-success-link {
    contain: inline-size;
}

/* On a phone the form drops the card so the fields come first, as checkout's
   delivery step does; the success page keeps it on top. */
@media (max-width: 880px) {
    .gh-portal-content.giftManage.is-form .gh-portal-gift-checkout-right {
        display: none;
    }

    /* As checkout: without the panel behind it, the close button takes the
       brand colour so it doesn't vanish on white. */
    .gh-portal-popup-container.full-size.giftManage:has(.is-form) .gh-portal-closeicon,
    .gh-portal-popup-container.full-size.giftManage:has(.is-form) .gh-portal-closeicon:hover {
        color: var(--brandcolor) !important;
    }
}
`;

const CheckIcon = () => (
  <svg
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="2.5"
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
  >
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const CopyIcon = () => (
  <svg
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    strokeWidth="2"
    viewBox="0 0 24 24"
    xmlns="http://www.w3.org/2000/svg"
  >
    <rect height="13" rx="2" ry="2" width="13" x="9" y="9" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

/** The gift link with Copy, as on the gift success page. */
const ShareLink = ({ link }: { link: string }) => {
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');
  const copied = copyState === 'copied';
  return (
    <div className="gh-portal-gift-checkout-section">
      <div className="gh-portal-gift-success-link">
        <span className="gh-portal-gift-success-link-url" data-testid="gift-manage-link">
          {link}
        </span>
        <button
          className={'gh-portal-gift-success-copy' + (copied ? ' is-copied' : '')}
          disabled={copyState === 'copying' || copied}
          type="button"
          onClick={async () => {
            setCopyState('copying');
            if (!(await copyTextToClipboard(link))) {
              setCopyState('failed');
              return;
            }
            setCopyState('copied');
            setTimeout(() => setCopyState('idle'), 2000);
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
      {copyState === 'failed' && (
        <p role="status">{t('Could not copy the gift link. Select and copy the link manually.')}</p>
      )}
    </div>
  );
};

const GiftManageForm = ({
  gift,
  id,
  manageKey,
  hash,
  context,
}: {
  gift: OpenGift;
  id: string;
  manageKey: string;
  hash: string | undefined;
  context: GiftManageContext & Required<Pick<GiftManageContext, 'api'>>;
}) => {
  const { site, brandColor, api, doAction } = context;
  const { cardRef, containerProps: cardTiltProps } = useCardTilt();

  const [current, setCurrent] = useState<DisplayedGift>(gift);
  const [email, setEmail] = useState(gift.recipient_email || '');
  const [date, setDate] = useState(gift.delivery_date || gift.today || '');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  // After a save, the success page instead of the form, as after checkout.
  const [saved, setSaved] = useState(false);

  const state = current.state;
  // Dates are written as gift checkout writes them. A delivery day is a
  // calendar day, read as one rather than as an instant in some timezone.
  const calendarDay = (value: string | null) => getDateString(parseDateValue(value));
  // Today picked for a gift due another day sends it as soon as it's saved.
  const sendsNow = date === current.today && current.delivery_date !== current.today;

  // Opening another link replaces this form, even while a save is under way.
  const isCurrentLink = () => hash === undefined || hash === window.location.hash;

  const save = async () => {
    if (locked || saving || !isCurrentLink()) {
      return;
    }

    const value = email.trim();
    const nextErrors: FieldErrors = {};
    if (!value) {
      nextErrors.email = t("Enter the recipient's email address");
    } else if (!Validator.isValidEmail(value)) {
      nextErrors.email = t('Invalid email address');
    }
    if (date && date < current.today) {
      nextErrors.date = t('Choose a date from today onwards');
    } else if (date && date > current.max_delivery_date) {
      nextErrors.date = t('Choose a date within a year of your purchase');
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      return;
    }

    const changes: DeliveryChanges = {};
    if (value !== current.recipient_email) {
      changes.recipient_email = value;
    }
    if (date !== current.delivery_date) {
      // Older Core interprets a future date as Send now if it becomes today.
      if (current.supports_send_now !== true) {
        setErrors({ date: t('The site does not support changing the delivery date yet.') });
        return;
      }
      changes.delivery_date = date;
      if (sendsNow) {
        changes.send_now = true;
      }
    }
    // Nothing changed still ends on the success page, as Portal's account
    // settings treat it as saved.
    if (!Object.keys(changes).length) {
      setSaved(true);
      return;
    }

    setSaving(true);
    setErrors({});
    setFailed(false);
    try {
      const response = await api.gift.updateDelivery({
        id,
        key: manageKey,
        changes,
      });
      const [next] = response.gifts;
      // Over what's shown, as a gift that ended meanwhile comes back with
      // only its state, and the gift card stays.
      setCurrent({ ...current, ...next });
      if ('id' in next) {
        setEmail(next.recipient_email || '');
        setDate(next.delivery_date || next.today);
      }
      setSaved(true);
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : null;
      const property = error instanceof Error && 'property' in error ? error.property : null;
      if (code === 'GIFT_DELIVERY_DAY_CHANGED') {
        setErrors({
          date: t('The site date changed. Reopen this link to confirm the delivery date.'),
        });
      } else if (code === 'GIFT_NOT_CHANGEABLE') {
        setLocked(true);
      } else if (property === 'recipient_email') {
        setErrors({ email: t('Invalid email address') });
      } else if (property === 'delivery_date') {
        setErrors({ date: t('Choose a date from today onwards') });
      } else {
        setFailed(true);
        if (!isCurrentLink()) {
          return;
        }
        doAction('showPopupNotification', {
          action: 'updateDelivery:failed',
          status: 'error',
          message: t('Failed to update delivery details'),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const bold = (text: ReactNode) => <strong>{text}</strong>;
  let body;
  const showingForm = state === 'scheduled' && !saved && !locked;

  if (showingForm) {
    // The checkout delivery step, cut down to what can still change.
    body = (
      <>
        <header className="gh-portal-gift-checkout-header">
          <h1 className="gh-portal-main-title">{t('Gift delivery details')}</h1>
        </header>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="gh-portal-gift-checkout-section">
            <InputField
              errorMessage={errors.email || ''}
              label={t("Recipient's email")}
              name="recipientEmail"
              placeholder={t('taylor@example.com')}
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setErrors((e) => ({ ...e, email: undefined }));
                setFailed(false);
              }}
            />
            <div className="gh-portal-gift-checkout-delivery-date">
              <div className="gh-portal-input-labelcontainer">
                <label className="gh-portal-input-label" htmlFor="gift-delivery-date">
                  {t('Delivery date')}
                </label>
              </div>
              <DatePicker
                ariaLabel={t('Delivery date')}
                hasError={!!errors.date}
                id="gift-delivery-date"
                max={current.max_delivery_date}
                min={current.today}
                // "Now" only when saving would send the gift immediately; a
                // gift on its own send day still waits for 9:00.
                minLabel={current.delivery_date !== current.today ? t('Now') : null}
                value={date}
                valueLabel={date ? calendarDay(date) : null}
                onChange={(value: string) => {
                  // Clearing the field keeps the saved date rather than "Now",
                  // which would send the gift at once.
                  setDate(value || current.delivery_date || current.today);
                  setErrors((e) => ({ ...e, date: undefined }));
                  setFailed(false);
                }}
              />
              {errors.date && (
                <p className="gh-portal-gift-checkout-delivery-error">{errors.date}</p>
              )}
            </div>
          </div>
          <div className="gh-portal-gift-checkout-cta-wrapper">
            <ActionButton
              brandColor={brandColor}
              classes="gh-portal-gift-checkout-cta"
              dataTestId="gift-manage-save"
              disabled={saving}
              isRunning={saving}
              label={failed ? t('Retry') : sendsNow ? t('Send now') : t('Save')}
              style={{ width: '100%' }}
              onClick={(event) => {
                event.preventDefault();
                void save();
              }}
            />
          </div>
        </form>
      </>
    );
  } else if (!locked && (state === 'scheduled' || state === 'sending' || state === 'sent')) {
    // The gift success page, naming where and when the gift goes.
    let title = t('Your gift is scheduled');
    let line = (
      <Interpolate
        mapping={{
          recipientEmail: bold(current.recipient_email),
          deliveryDate: bold(calendarDay(current.delivery_date)),
        }}
        string={t("We'll email it to {recipientEmail} on {deliveryDate}.")}
      />
    );
    if (state === 'sending') {
      title = t('Your gift is on its way');
      line = (
        <Interpolate
          mapping={{ recipientEmail: bold(current.recipient_email) }}
          string={t("We're emailing it to {recipientEmail} now.")}
        />
      );
    } else if (state === 'sent') {
      title = t('Your gift has been sent');
      line = (
        <Interpolate
          mapping={{
            recipientEmail: bold(current.recipient_email),
            sentDate: bold(getDateString(current.sent_at)),
          }}
          string={t('We emailed it to {recipientEmail} on {sentDate}.')}
        />
      );
    }
    body = (
      <header className="gh-portal-gift-checkout-header">
        <span aria-hidden="true" className="gh-portal-gift-success-badge">
          <CheckIcon />
        </span>
        <h1 className="gh-portal-main-title">{title}</h1>
        <p className="gh-portal-gift-checkout-subtitle" role={saved ? 'status' : undefined}>
          {line}
        </p>
      </header>
    );
  } else if (state === 'bounced' || state === 'failed') {
    // The words of the email Ghost sends the buyer when a gift bounces.
    body = (
      <>
        <header className="gh-portal-gift-checkout-header">
          <h1 className="gh-portal-main-title">{t("We couldn't deliver your gift")}</h1>
          <p className="gh-portal-gift-checkout-subtitle">
            <Interpolate
              mapping={{ recipientEmail: bold(current.recipient_email) }}
              string={t(
                "We couldn't deliver your gift to {recipientEmail}. Send them the gift link below so they can redeem it.",
              )}
            />
          </p>
        </header>
        {current.link && <ShareLink link={current.link} />}
      </>
    );
  } else {
    // Redeemed, expired or refunded, or a gift the buyer chose to share
    // themselves (whose receipt never carries this link).
    body = (
      <header className="gh-portal-gift-checkout-header">
        <h1 className="gh-portal-main-title">{t('This gift can no longer be changed')}</h1>
      </header>
    );
  }

  return (
    <div className={'gh-portal-content giftManage' + (showingForm ? ' is-form' : '')}>
      <CloseButton />
      <div className="gh-portal-gift-checkout">
        <div className="gh-portal-gift-checkout-left">
          <div aria-hidden="true" className="gh-portal-gift-checkout-bg" />
          <div className="gh-portal-gift-checkout-inner">{body}</div>
        </div>

        <div className="gh-portal-gift-checkout-right" {...cardTiltProps}>
          <div className="gh-portal-gift-checkout-right-panel">
            <div className="gh-portal-gift-checkout-card-stack">
              <GiftCard
                cardRef={cardRef}
                duration={getGiftDurationLabel({
                  cadence: current.cadence,
                  duration: current.duration,
                })}
                fromName={current.buyer_name || ''}
                siteIcon={site?.icon ?? null}
                siteTitle={site?.title || ''}
                tierName={current.tier_name}
                toName={current.recipient_name || ''}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// A new link (another gift) starts the page afresh, even when only the hash changed.
const GiftManagePage = () => {
  const context = useContext(AppContext) as GiftManageContext;
  const { pageData } = context;
  if (!pageData?.gift || !pageData.id || !pageData.key || !context.api) {
    return null;
  }
  const { gift, hash, id, key } = pageData;
  return (
    <GiftManageForm
      key={`${id}:${key}`}
      context={{ ...context, api: context.api }}
      gift={gift}
      hash={hash}
      id={id}
      manageKey={key}
    />
  );
};

export default GiftManagePage;
