import { useContext, useState } from 'react';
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
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const CopyIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

/** The gift link with Copy, as on the gift success page. */
const ShareLink = ({ link }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="gh-portal-gift-checkout-section">
      <div className="gh-portal-gift-success-link">
        <span className="gh-portal-gift-success-link-url" data-testid="gift-manage-link">
          {link}
        </span>
        <button
          className={'gh-portal-gift-success-copy' + (copied ? ' is-copied' : '')}
          type="button"
          onClick={() => {
            copyTextToClipboard(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? t('Copied') : t('Copy')}
        </button>
      </div>
    </div>
  );
};

const GiftManageForm = ({ gift }) => {
  const { site, brandColor, pageData, api, doAction } = useContext(AppContext);
  const { cardRef, containerProps: cardTiltProps } = useCardTilt();

  const [current, setCurrent] = useState(gift);
  const [email, setEmail] = useState(gift?.recipient_email || '');
  const [date, setDate] = useState(gift?.delivery_date || gift?.today || '');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // After a save, the success page instead of the form, as after checkout.
  const [saved, setSaved] = useState(false);

  if (!current) {
    return null;
  }

  const state = current.state;
  // Dates are written as gift checkout writes them. A delivery day is a
  // calendar day, read as one rather than as an instant in some timezone.
  const calendarDay = (value) => getDateString(parseDateValue(value));
  // Today picked for a gift due another day sends it as soon as it's saved.
  const sendsNow = date === current.today && current.delivery_date !== current.today;

  const save = async () => {
    const value = email.trim();
    const nextErrors = {};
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

    const changes = {};
    if (value !== current.recipient_email) {
      changes.recipient_email = value;
    }
    if (date !== current.delivery_date) {
      changes.delivery_date = date;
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
        id: pageData.id,
        key: pageData.key,
        changes,
      });
      const next = response?.gifts?.[0];
      if (next) {
        // Over what's shown, as a gift that ended meanwhile comes back with
        // only its state, and the gift card stays.
        setCurrent({ ...current, ...next });
        setEmail(next.recipient_email || '');
        setDate(next.delivery_date || next.today || '');
      }
      setSaved(true);
    } catch (error) {
      if (error?.property === 'recipient_email') {
        setErrors({ email: t('Invalid email address') });
      } else if (error?.property === 'delivery_date') {
        setErrors({ date: t('Choose a date from today onwards') });
      } else {
        // Keep what was typed. The button offers to try again, unless the gift
        // was sent or ended while the page was open: then no retry can work.
        const notChangeable = error?.code === 'GIFT_NOT_CHANGEABLE';
        setFailed(!notChangeable);
        doAction('showPopupNotification', {
          action: 'updateDelivery:failed',
          status: 'error',
          message: notChangeable
            ? t('This gift can no longer be changed')
            : t('Failed to update delivery details'),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const bold = (text) => <strong>{text}</strong>;
  let body;
  const showingForm = state === 'scheduled' && !saved;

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
                onChange={(value) => {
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
              retry={failed}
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
  } else if (state === 'scheduled' || state === 'sending' || state === 'sent') {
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
        <span className="gh-portal-gift-success-badge" aria-hidden="true">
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
          <div className="gh-portal-gift-checkout-bg" aria-hidden="true" />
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
                fromName={current.buyer_name || undefined}
                siteIcon={site?.icon}
                siteTitle={site?.title || ''}
                tierName={current.tier_name}
                toName={current.recipient_name || undefined}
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
  const { pageData } = useContext(AppContext);
  const gift = pageData?.gift;
  return gift ? <GiftManageForm key={`${gift.id}:${pageData.key}`} gift={gift} /> : null;
};

export default GiftManagePage;
