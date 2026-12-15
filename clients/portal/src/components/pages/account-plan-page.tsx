import React, { useContext, useState } from 'react';
import type { MouseEventHandler } from 'react';
import AppContext from '../../app-context';
import ActionButton from '../common/action-button';
import CloseButton from '../common/close-button';
import BackButton from '../common/back-button';
import SignupGiftPromotion from '../common/signup-gift-promotion';
import TierRequirements, {
  answeredAll,
  answersOf,
  useAskedRequirements,
} from '../common/tier-requirements';
import { MultipleProductsPlansSection } from '../common/plans-section';
import { getDateString } from '../../utils/date-time';
import {
  addMonths,
  formatNumber,
  formatPrice,
  getAvailablePrices,
  getCurrencySymbol,
  getFilteredPrices,
  isArchivedTier,
  isFreeMonthsOffer,
  getMemberActivePrice,
  getMemberActiveProduct,
  getMemberSubscription,
  getOfferOffAmount,
  getPriceFromSubscription,
  getProductFromPrice,
  getSubscriptionFromId,
  getUpdatedOfferPrice,
  getUpgradeProducts,
  isComplimentaryMember,
  isGiftMember,
  isPaidMember,
} from '../../utils/helpers';
import Interpolate from '@doist/react-interpolate';
import { t } from '../../utils/i18n';
import { translateCadence } from '../../utils/helpers';
import type { SubscriptionPriceDetails } from '../../utils/helpers';
import type { MultipleProductsPlansSectionProps } from '../common/plans-section';
import type { ChangePlanSelectHandler, ChooseSignupHandler } from '../common/products-section';
import type { Answers, SiteRequirement } from '../../utils/tier-requirements';
import type { FieldInput } from '../../utils/custom-fields';
import type { Member, Subscription } from '../../types/member';
import type { Offer } from '../../types/offer';
import type { AvailablePrice } from '../../types/site';

type ConfirmationType = 'changePlan' | 'cancel' | 'subscribe' | 'offerRetention';

/** The plan a confirmation is about: a price the member picked, or the one they are subscribed to. */
type ConfirmationPlan = AvailablePrice | SubscriptionPriceDetails;

/** What the member answered what the new tier requires, and the inputs they were asked in. */
type PlanChangeAnswers = { answers: Answers; asked: FieldInput[] };

type ConfirmHandler = (event: React.SyntheticEvent, data: PlanChangeAnswers | string) => void;

type CancelSubscriptionHandler = (data: {
  subscriptionId: string;
  cancelAtPeriodEnd?: boolean | undefined;
}) => void;

export const AccountPlanPageStyles = `
    .account-plan.full-size .gh-portal-main-title {
        font-size: 3.2rem;
        margin-top: 44px;
    }

    .gh-portal-accountplans-main {
        margin-top: 24px;
        margin-bottom: 0;
    }

    .gh-portal-expire-container {
        margin: 32px 0 0;
    }

    .gh-portal-cancellation-form p {
        margin-bottom: 12px;
    }

    .gh-portal-cancellation-form .gh-portal-input-section {
        margin-bottom: 20px;
    }

    .gh-portal-cancellation-form .gh-portal-input {
        resize: none;
        width: 100%;
        height: 62px;
        padding: 6px 12px;
    }

    .gh-portal-retention-offer {
        margin-top: -24px !important;
    }

    .gh-portal-retention-offer > p {
        max-width: 400px;
        margin-inline: auto;
    }

    .gh-portal-retention-offer-price {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 16px;
    }

    .gh-portal-retention-offer-price .gh-portal-offer-oldprice {
        margin: 4px 0 0;
    }

    .gh-portal-retention-offer .gh-portal-offer-details > .footnote:first-child {
        margin-top: 12px;
    }
`;

type ConfirmationTitleArgs = {
  confirmationType: ConfirmationType | null | undefined;
  pendingOffer: Pick<Offer, 'display_title'> | null | undefined;
};

function getConfirmationPageTitle({ confirmationType, pendingOffer }: ConfirmationTitleArgs) {
  if (confirmationType === 'changePlan') {
    return t('Confirm subscription');
  } else if (confirmationType === 'cancel') {
    return t('Cancel subscription');
  } else if (confirmationType === 'subscribe') {
    return t('Subscribe');
  } else if (confirmationType === 'offerRetention') {
    return pendingOffer?.display_title || t('Before you go');
  }
  return undefined;
}

type HeaderProps = ConfirmationTitleArgs & {
  showConfirmation: boolean | undefined;
};

const Header = ({ showConfirmation, confirmationType, pendingOffer }: HeaderProps) => {
  const { member } = useContext(AppContext);
  let title: string | undefined = isPaidMember({ member }) ? t('Change plan') : t('Choose a plan');
  if (showConfirmation) {
    title = getConfirmationPageTitle({ confirmationType, pendingOffer });
  }
  return (
    <header className="gh-portal-detail-header">
      <h3 className="gh-portal-main-title">{title}</h3>
    </header>
  );
};

type CancelSubscriptionButtonProps = {
  member: Partial<Member> | null | undefined;
  onCancelSubscription: CancelSubscriptionHandler;
  action: string;
  brandColor: string;
};

const CancelSubscriptionButton = ({
  member,
  onCancelSubscription,
  action,
  brandColor,
}: CancelSubscriptionButtonProps) => {
  if (!member?.paid) {
    return null;
  }
  if (isGiftMember({ member })) {
    return null;
  }
  const subscription = getMemberSubscription({ member });
  if (!subscription) {
    return null;
  }

  // Hide the button if subscription is due cancellation
  if (subscription.cancel_at_period_end) {
    return null;
  }
  const label = t('Cancel subscription');
  const isRunning = ['cancelSubscription:running'].includes(action);
  const disabled = isRunning ? true : false;
  const isPrimary = !!subscription.cancel_at_period_end;
  // Preserve the legacy camelCase lookup during conversion.
  const isDestructive = !Reflect.get(subscription, 'cancelAtPeriodEnd');

  return (
    <div className="gh-portal-expire-container">
      <ActionButton
        brandColor={brandColor}
        classes="gh-portal-btn-text mt2 mb4"
        dataTestId={'cancel-subscription'}
        disabled={disabled}
        isDestructive={isDestructive}
        isPrimary={isPrimary}
        isRunning={isRunning}
        label={label}
        style={{
          width: '100%',
        }}
        onClick={() => {
          onCancelSubscription({
            subscriptionId: subscription.id,
            cancelAtPeriodEnd: true,
          });
        }}
      />
    </div>
  );
};

/** What a change asks for when it asks nothing, the same on every render. */
const NO_REQUIREMENTS: SiteRequirement[] = [];

type PlanConfirmationSectionProps = {
  plan: ConfirmationPlan | null | undefined;
  type: ConfirmationType | null | undefined;
  onConfirm: ConfirmHandler;
};

// For confirmation flows
const PlanConfirmationSection = ({ plan, type, onConfirm }: PlanConfirmationSectionProps) => {
  const { site, action, member, brandColor, fieldErrors } = useContext(AppContext);
  const [reason, setReason] = useState('');
  const currentActivePlan = getMemberActivePrice({ member });
  const product = getProductFromPrice({ site, priceId: plan?.id });
  // What the new tier requires of its members, asked for here as changing tier skips a checkout.
  // A change of billing period keeps the tier, so asks nothing.
  const changesTier =
    product?.id !== getProductFromPrice({ site, priceId: currentActivePlan?.id })?.id;
  const requirements = (changesTier && product?.requirements) || NO_REQUIREMENTS;
  const asked = useAskedRequirements(requirements, member?.metafields);
  const subscription = getMemberSubscription({ member });
  if (!subscription) {
    throw new TypeError(`Cannot read properties of ${subscription} (reading 'current_period_end')`);
  }
  if (!currentActivePlan || !plan) {
    throw new TypeError(`Cannot read properties of ${currentActivePlan ?? plan} (reading 'id')`);
  }
  const isRunning = [
    'updateSubscription:running',
    'checkoutPlan:running',
    'cancelSubscription:running',
  ].includes(action);
  const label = t('Confirm');
  const planStartDate = getDateString(subscription.current_period_end);
  let planStartingMessage = t('Starting {startDate}', { startDate: planStartDate });
  if (currentActivePlan.id !== plan.id) {
    planStartingMessage = t('Starting today');
  }
  const priceString = formatNumber(plan.price);
  const planStartMessage = `${plan.currency_symbol}${priceString}/${translateCadence(plan.interval)} – ${planStartingMessage}`;
  const priceLabel = product?.name;
  if (type === 'changePlan') {
    return (
      <div className="gh-portal-logged-out-form-container">
        <div className="gh-portal-list mb6">
          <section>
            <div className="gh-portal-list-detail">
              <h3>{t('Account')}</h3>
              <p>{member?.email}</p>
            </div>
          </section>
          <section>
            <div className="gh-portal-list-detail">
              <h3>{priceLabel}</h3>
              <p>{planStartMessage}</p>
            </div>
          </section>
        </div>
        {asked.inputs.length > 0 && (
          <div className="gh-portal-section mb6">
            <TierRequirements asked={asked} errors={fieldErrors || {}} />
          </div>
        )}
        <ActionButton
          brandColor={brandColor}
          dataTestId={'confirm-action'}
          disabled={!answeredAll(asked)}
          isPrimary={true}
          isRunning={isRunning}
          label={label}
          style={{
            width: '100%',
            height: '40px',
          }}
          onClick={(e) => onConfirm(e, { answers: answersOf(asked), asked: asked.inputs })}
        />
      </div>
    );
  } else {
    return (
      <div className="gh-portal-logged-out-form-container gh-portal-cancellation-form">
        <p>
          <Interpolate
            mapping={{
              periodEnd: <strong>{getDateString(subscription.current_period_end)}</strong>,
            }}
            string={t(
              `If you cancel your subscription now, you will continue to have access until {periodEnd}.`,
            )}
          />
        </p>
        <section className="gh-portal-input-section">
          <div className="gh-portal-input-labelcontainer">
            <label className="gh-portal-input-label">{t('Cancellation reason')}</label>
          </div>
          <textarea
            key="cancellation_reason"
            className="gh-portal-input"
            data-test-input="cancellation-reason"
            {...{ label: 'Cancellation reason', type: 'text' }}
            maxLength={500}
            name="cancellation_reason"
            placeholder=""
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </section>
        <ActionButton
          brandColor={brandColor}
          dataTestId={'confirm-cancel-subscription'}
          isPrimary={true}
          isRunning={isRunning}
          label={t('Confirm cancellation')}
          style={{
            width: '100%',
            height: '40px',
          }}
          onClick={(e) => onConfirm(e, reason)}
        />
      </div>
    );
  }
};

// For paid members
type ChangePlanSectionProps = {
  selectedPlan: string | null | undefined;
  onPlanSelect: ChangePlanSelectHandler;
  onCancelSubscription: CancelSubscriptionHandler;
};

const ChangePlanSection = ({
  selectedPlan,
  onPlanSelect,
  onCancelSubscription,
}: ChangePlanSectionProps) => {
  const { member, action, brandColor } = useContext(AppContext);
  return (
    <section>
      <div className="gh-portal-section gh-portal-accountplans-main">
        <PlansOrProductSection
          changePlan={true}
          selectedPlan={selectedPlan}
          onPlanSelect={onPlanSelect}
        />
      </div>
      <CancelSubscriptionButton {...{ member, onCancelSubscription, action, brandColor }} />
    </section>
  );
};

type PlansOrProductSectionProps = Pick<
  MultipleProductsPlansSectionProps,
  'selectedPlan' | 'onPlanSelect' | 'changePlan'
> & {
  /** Missing in the change-plan flow, which does not check out. */
  onPlanCheckout?: ChooseSignupHandler | undefined;
};

function PlansOrProductSection({
  selectedPlan,
  onPlanSelect,
  onPlanCheckout,
  changePlan = false,
}: PlansOrProductSectionProps) {
  const { site, member } = useContext(AppContext);
  const products = getUpgradeProducts({ site, member });
  const isComplimentary = isComplimentaryMember({ member });
  const activeProduct = getMemberActiveProduct({ member, site });
  return (
    <MultipleProductsPlansSection
      changePlan={changePlan}
      products={
        products.length > 0 || isComplimentary || !activeProduct ? products : [activeProduct]
      }
      selectedPlan={selectedPlan}
      onPlanCheckout={onPlanCheckout}
      onPlanSelect={onPlanSelect}
    />
  );
}

type RetentionOfferTerms = Pick<
  Offer,
  'type' | 'amount' | 'duration' | 'redemption_type' | 'duration_in_months' | 'cadence'
>;

function getRetentionOfferLabel(offer: RetentionOfferTerms, amountOff: string) {
  if (isFreeMonthsOffer(offer)) {
    const months = offer.duration_in_months;
    if (months === 1) {
      return t('1 month free');
    }
    return t('{months} months free', { months });
  }

  return t('{amount} off', { amount: amountOff });
}

function getRetentionOfferMessage(
  offer: RetentionOfferTerms,
  originalPrice: string,
  currency: string,
  amountOff: string,
  subscription: Pick<Subscription, 'current_period_end'>,
) {
  if (isFreeMonthsOffer(offer)) {
    const months = offer.duration_in_months;
    const nextPaymentDate = addMonths(subscription.current_period_end, months);
    const nextPaymentDateFormatted = nextPaymentDate
      ? nextPaymentDate.toLocaleDateString('en-GB', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        })
      : null;

    if (nextPaymentDateFormatted) {
      if (months === 1) {
        return t("Enjoy a free month on us. You won't be charged until {newBillingDate}.", {
          newBillingDate: nextPaymentDateFormatted,
        });
      }
      return t("Enjoy {months} free months on us. You won't be charged until {newBillingDate}.", {
        months,
        newBillingDate: nextPaymentDateFormatted,
      });
    }

    if (months === 1) {
      return t('Enjoy a free month on us.');
    }
    return t('Enjoy {months} free months on us.', { months });
  }

  if (offer.duration === 'forever') {
    return t('Enjoy {amountOff} off forever.', { amountOff });
  }

  if (offer.duration === 'once') {
    return t(
      'Save {amountOff} on your next billing cycle. Then {currency}{originalPrice}/{cadence}.',
      { amountOff, currency, originalPrice, cadence: translateCadence(offer.cadence) },
    );
  }

  if (offer.duration === 'repeating' && offer.duration_in_months === 1) {
    return t(
      'Save {amountOff} on your next billing cycle. Then {currency}{originalPrice}/{cadence}.',
      { amountOff, currency, originalPrice, cadence: translateCadence(offer.cadence) },
    );
  }

  if (offer.duration === 'repeating' && (offer.duration_in_months ?? 0) > 1) {
    return t(
      'Save {amountOff} on your next {durationInMonths} billing cycles. Then {currency}{originalPrice}/{cadence}.',
      {
        amountOff,
        durationInMonths: offer.duration_in_months,
        currency,
        originalPrice,
        cadence: translateCadence(offer.cadence),
      },
    );
  }

  return '';
}

type RetentionOfferSectionProps = {
  subscription: Subscription;
  offer: Offer;
  onAcceptOffer: MouseEventHandler<HTMLButtonElement>;
  onDeclineOffer: MouseEventHandler<HTMLButtonElement>;
};

const RetentionOfferSection = ({
  subscription,
  offer,
  onAcceptOffer,
  onDeclineOffer,
}: RetentionOfferSectionProps) => {
  const { brandColor, action } = useContext(AppContext);
  const isAcceptingOffer = action === 'applyOffer:running';

  const price = getPriceFromSubscription({ subscription });
  if (!price) {
    throw new TypeError(`Cannot read properties of ${price} (reading 'amount')`);
  }
  const originalAmount = price.amount / 100;
  const originalPrice = formatPrice(originalAmount);
  const currency = getCurrencySymbol(price.currency);
  const updatedAmount = getUpdatedOfferPrice({ offer, price });
  const discountedPrice = formatPrice(updatedAmount);
  const amountOff = getOfferOffAmount({ offer });

  const cadenceLabel = offer.cadence === 'month' ? t('Monthly') : t('Yearly');

  let productCadenceLabel = cadenceLabel;
  const tier = subscription.tier;
  if (tier && tier.name) {
    productCadenceLabel = `${tier.name} - ${cadenceLabel}`;
  }

  const displayDescription =
    offer.display_description ||
    t("We'd hate to see you leave. How about a special offer to stay?");

  const offerLabel = getRetentionOfferLabel(offer, amountOff);
  const offerMessage = getRetentionOfferMessage(
    offer,
    originalPrice,
    currency,
    amountOff,
    subscription,
  );

  return (
    <div className="gh-portal-logged-out-form-container gh-portal-offer gh-portal-retention-offer">
      <p className="gh-portal-text-center">{displayDescription}</p>

      <div className="gh-portal-offer-bar">
        <div className="gh-portal-offer-title">
          <h4>{productCadenceLabel}</h4>
          <h5 className="gh-portal-discount-label">{offerLabel}</h5>
        </div>

        <div className="gh-portal-offer-details">
          {!isFreeMonthsOffer(offer) && (
            <div className="gh-portal-retention-offer-price">
              <div className="gh-portal-product-price">
                <span className="currency-sign">{currency}</span>
                <span className="amount">{discountedPrice}</span>
              </div>
              <div className="gh-portal-offer-oldprice">
                {currency}
                {originalPrice}
              </div>
            </div>
          )}
          <p className="footnote">{offerMessage}</p>
        </div>

        <ActionButton
          brandColor={brandColor}
          dataTestId={'accept-retention-offer'}
          disabled={isAcceptingOffer}
          isPrimary={true}
          isRunning={isAcceptingOffer}
          label={t('Continue subscription')}
          style={{
            width: '100%',
            height: '40px',
            marginTop: '20px',
          }}
          onClick={onAcceptOffer}
        />
      </div>

      <ActionButton
        brandColor={brandColor}
        classes={'gh-portal-btn-text'}
        dataTestId={'decline-retention-offer'}
        isDestructive={true}
        isPrimary={false}
        label={t('No thanks, I want to cancel')}
        style={{
          width: '100%',
          marginTop: '32px',
          marginBottom: '24px',
        }}
        onClick={onDeclineOffer}
      />
    </div>
  );
};

// For free members
type UpgradePlanSectionProps = {
  plans: AvailablePrice[];
  selectedPlan: string | null | undefined;
  onPlanSelect: ChangePlanSelectHandler;
  onPlanCheckout: ChooseSignupHandler;
};

const UpgradePlanSection = ({
  plans,
  selectedPlan,
  onPlanSelect,
  onPlanCheckout,
}: UpgradePlanSectionProps) => {
  const { member } = useContext(AppContext);
  // const {action, brandColor} = useContext(AppContext);
  // const isRunning = ['checkoutPlan:running'].includes(action);
  let singlePlanClass = '';
  if (plans.length === 1) {
    singlePlanClass = 'singleplan';
  }
  return (
    <section>
      <div className={`gh-portal-section gh-portal-accountplans-main ${singlePlanClass}`}>
        <PlansOrProductSection
          selectedPlan={selectedPlan}
          onPlanCheckout={onPlanCheckout}
          onPlanSelect={onPlanSelect}
        />
      </div>
      {!isPaidMember({ member }) && (
        <SignupGiftPromotion className="gh-portal-signup-message" lastPage="accountPlan" />
      )}
      {/* <ActionButton
                onClick={e => onPlanCheckout(e)}
                isRunning={isRunning}
                isPrimary={true}
                brandColor={brandColor}
                label={'Continue'}
                style={{height: '40px', width: '100%', marginTop: '24px'}}
            /> */}
    </section>
  );
};

// Shown when there are no paid plans to display (e.g. a member reaches the
// plans page via a theme button or deep link while the site has no paid tiers).
const NoPlansAvailableMessage = () => {
  return (
    <section>
      <div className="gh-portal-section">
        <p
          className="gh-portal-no-plans-available-notification"
          data-testid="no-plans-available-notification-text"
        >
          {t('Sorry, no paid plans are available.')}
        </p>
      </div>
    </section>
  );
};

type PlansContainerProps = {
  plans: AvailablePrice[];
  selectedPlan: string | null | undefined;
  confirmationPlan: ConfirmationPlan | null | undefined;
  confirmationType: ConfirmationType | null | undefined;
  showConfirmation?: boolean | undefined;
  pendingOffer: Offer | null | undefined;
  onPlanSelect: ChangePlanSelectHandler;
  onPlanCheckout: ChooseSignupHandler;
  onConfirm: ConfirmHandler;
  onCancelSubscription: CancelSubscriptionHandler;
  onAcceptRetentionOffer: MouseEventHandler<HTMLButtonElement>;
  onDeclineRetentionOffer: MouseEventHandler<HTMLButtonElement>;
};

const PlansContainer = ({
  plans,
  selectedPlan,
  confirmationPlan,
  confirmationType,
  showConfirmation = false,
  pendingOffer,
  onPlanSelect,
  onPlanCheckout,
  onConfirm,
  onCancelSubscription,
  onAcceptRetentionOffer,
  onDeclineRetentionOffer,
}: PlansContainerProps) => {
  const { member } = useContext(AppContext);
  // Plan upgrade flow for free, complimentary, or gift members.
  if (!isPaidMember({ member }) || isComplimentaryMember({ member }) || isGiftMember({ member })) {
    // No paid plans to choose from. This covers the deep-link / theme-button
    // entry point (#/portal/account/plans), which cannot be gated in-app,
    // where the body would otherwise render blank under the page header.
    if (plans.length === 0) {
      return <NoPlansAvailableMessage />;
    }
    return <UpgradePlanSection {...{ plans, selectedPlan, onPlanSelect, onPlanCheckout }} />;
  }

  // Plan change flow for a paid member
  if (!showConfirmation) {
    return <ChangePlanSection {...{ selectedPlan, onCancelSubscription, onPlanSelect }} />;
  }

  // Retention offer flow - shown before cancellation confirmation
  if (confirmationType === 'offerRetention' && pendingOffer) {
    const subscription = getMemberSubscription({ member });

    if (subscription) {
      return (
        <RetentionOfferSection
          offer={pendingOffer}
          subscription={subscription}
          onAcceptOffer={onAcceptRetentionOffer}
          onDeclineOffer={onDeclineRetentionOffer}
        />
      );
    }
  }

  // Plan confirmation flow for cancel/update flows. Drawn afresh for each plan, as what a member
  // is asked starts from the plan's tier.
  return (
    <PlanConfirmationSection
      key={confirmationPlan?.id}
      {...{
        plan: confirmationPlan,
        type: confirmationType,
        onConfirm,
      }}
    />
  );
};

type AccountPlanPageState = {
  selectedPlan: string | null | undefined;
  pendingOffer: Offer | null | undefined;
  targetSubscriptionId: string | null;
  showConfirmation?: boolean | undefined;
  confirmationPlan?: ConfirmationPlan | null | undefined;
  confirmationType?: ConfirmationType | null | undefined;
};

export default class AccountPlanPage extends React.Component<
  Record<string, never>,
  AccountPlanPageState
> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;
  declare prices: AvailablePrice[];
  declare timeoutId: ReturnType<typeof setTimeout> | undefined;

  constructor(props: Record<string, never>, context: React.ContextType<typeof AppContext>) {
    super(props, context);
    this.state = this.getInitialState();
  }

  override componentDidMount() {
    const { member, site } = this.context;
    if (!member) {
      this.context.doAction('switchPage', {
        page: 'signin',
      });
      return;
    }

    // Gift members on an active tier can only continue on the same tier via AccountHomePage "Continue" button
    // Redirect them home if they land here via deep link (#/portal/account/plans)
    if (isGiftMember({ member }) && !isArchivedTier({ member, site })) {
      this.context.doAction('switchPage', {
        page: 'accountHome',
      });
      return;
    }

    this.handleCancelActionFromPageData();
  }

  override componentDidUpdate() {
    this.handleCancelActionFromPageData();
  }

  override componentWillUnmount() {
    clearTimeout(this.timeoutId);
  }

  getRetentionOfferSignature(offer: Offer | null | undefined) {
    if (!offer) {
      return '';
    }

    return [
      offer.id,
      offer.display_title || '',
      offer.display_description || '',
      offer.type || '',
      offer.cadence || '',
      offer.amount || 0,
      offer.duration || '',
      offer.duration_in_months || 0,
      offer.currency || '',
      offer.status || '',
      offer.tier?.id || '',
    ].join('|');
  }

  handleCancelActionFromPageData() {
    const { member, pageData, offers } = this.context;

    if (!member || pageData?.action !== 'cancel' || !pageData?.subscriptionId) {
      return;
    }

    const nextRetentionOffer =
      (offers || []).find((offer) => offer.redemption_type === 'retention') || null;
    const nextRetentionOfferSignature = this.getRetentionOfferSignature(nextRetentionOffer);
    const currentRetentionOfferSignature = this.getRetentionOfferSignature(this.state.pendingOffer);

    const shouldRefreshRetentionFlow =
      this.state.targetSubscriptionId !== pageData.subscriptionId ||
      this.state.confirmationType !== 'offerRetention' ||
      nextRetentionOfferSignature !== currentRetentionOfferSignature;

    if (shouldRefreshRetentionFlow) {
      this.onCancelSubscription({ subscriptionId: pageData.subscriptionId });
    }

    // Clear action so normal navigation doesn't continuously re-trigger
    pageData.action = null;
  }

  getInitialState(): AccountPlanPageState {
    const { member, site } = this.context;

    this.prices = getAvailablePrices({ site });
    const activePrice = getMemberActivePrice({ member });

    // Only filter by currency for real Stripe subscriptions. Synthetic
    // complimentary/gift subscriptions have an empty price_id and a
    // hardcoded USD currency, which would wrongly filter out all plans
    // on non-USD sites (matches the `activePrice?.id` guard in
    // getUpgradeProducts).
    if (activePrice?.id) {
      this.prices = getFilteredPrices({ prices: this.prices, currency: activePrice.currency });
    }

    let selectedPrice = activePrice
      ? this.prices.find((d) => {
          return d.id === activePrice.id;
        })
      : null;

    // Select first plan as default for free member
    if (!isPaidMember({ member }) && this.prices.length > 0) {
      selectedPrice = this.prices[0];
    }
    const selectedPriceId = selectedPrice ? selectedPrice.id : null;
    return {
      selectedPlan: selectedPriceId,
      pendingOffer: null,
      targetSubscriptionId: null,
    };
  }

  handleSignout(e: React.SyntheticEvent) {
    e.preventDefault();
    this.context.doAction('signout');
  }

  onBack() {
    if (this.state.showConfirmation) {
      this.cancelConfirmPage();
    } else if (this.context.lastPage === 'accountPlan') {
      // Returning from gift checkout leaves lastPage pointing back to this page.
      this.context.doAction('switchPage', { page: 'accountHome' });
    } else {
      this.context.doAction('back');
    }
  }

  cancelConfirmPage() {
    // The inputs a refusal was about go with the confirmation.
    this.context.doAction('clearFieldErrors');
    this.setState({
      showConfirmation: false,
      confirmationPlan: null,
      confirmationType: null,
      pendingOffer: null,
      targetSubscriptionId: null,
    });
  }

  /** `given` is what the member answered what the new tier requires, and the inputs they were asked in. */
  onPlanCheckout(priceId: string | null | undefined, given?: PlanChangeAnswers | undefined) {
    const { doAction, member } = this.context;
    let { confirmationPlan, selectedPlan } = this.state;
    if (priceId) {
      selectedPlan = priceId;
    }

    if (
      isPaidMember({ member }) &&
      !isComplimentaryMember({ member }) &&
      !isGiftMember({ member })
    ) {
      const subscription = getMemberSubscription({ member });
      const subscriptionId = subscription ? subscription.id : '';
      if (subscriptionId && confirmationPlan) {
        doAction('updateSubscription', {
          plan: confirmationPlan.name,
          planId: confirmationPlan.id,
          subscriptionId,
          cancelAtPeriodEnd: false,
          answers: given?.answers,
          asked: given?.asked,
        });
      }
    } else {
      doAction('checkoutPlan', { plan: selectedPlan });
    }
  }

  onPlanSelect = (e: React.SyntheticEvent | null, priceId: string | undefined) => {
    e?.preventDefault();

    const { member } = this.context;

    // Work as checkboxes for free, complimentary, and gift members and as button for paid Stripe members.
    if (
      !isPaidMember({ member }) ||
      isComplimentaryMember({ member }) ||
      isGiftMember({ member })
    ) {
      // Hack: React checkbox gets out of sync with dom state with instant update
      this.timeoutId = setTimeout(() => {
        this.setState(() => {
          return {
            selectedPlan: priceId,
          };
        });
      }, 5);
    } else {
      const confirmationPrice = this.prices.find((d) => d.id === priceId);
      const activePlan = this.getActivePriceId({ member });
      const confirmationType = activePlan ? 'changePlan' : 'subscribe';
      if (priceId !== this.state.selectedPlan) {
        this.setState({
          confirmationPlan: confirmationPrice,
          confirmationType,
          showConfirmation: true,
        });
      }
    }
  };

  onCancelSubscription({ subscriptionId }: { subscriptionId: string }) {
    const { member, offers } = this.context;
    const subscription = getSubscriptionFromId({ subscriptionId, member });
    if (!subscription) {
      return;
    }
    const subscriptionPlan = getPriceFromSubscription({ subscription });
    const retentionOffers = (offers || []).filter((o) => o.redemption_type === 'retention');

    if (retentionOffers.length > 0) {
      // Show retention offer instead of going straight to cancellation
      this.setState({
        showConfirmation: true,
        confirmationPlan: subscriptionPlan,
        confirmationType: 'offerRetention',
        pendingOffer: retentionOffers[0], // Show first available offer
        targetSubscriptionId: subscriptionId,
      });
    } else {
      // No retention offers, go straight to cancellation
      this.setState({
        showConfirmation: true,
        confirmationPlan: subscriptionPlan,
        confirmationType: 'cancel',
        pendingOffer: null,
        targetSubscriptionId: subscriptionId,
      });
    }
  }

  onAcceptRetentionOffer() {
    const { pendingOffer, targetSubscriptionId } = this.state;

    if (!targetSubscriptionId || !pendingOffer) {
      return;
    }

    this.context.doAction('applyOffer', {
      subscriptionId: targetSubscriptionId,
      offerId: pendingOffer.id,
    });
  }

  onDeclineRetentionOffer() {
    // User declined the offer, proceed to cancellation confirmation
    this.setState({
      confirmationType: 'cancel',
      pendingOffer: null,
    });
  }

  onCancelSubscriptionConfirmation(reason: string) {
    const { targetSubscriptionId } = this.state;
    if (!targetSubscriptionId) {
      return;
    }
    this.context.doAction('cancelSubscription', {
      subscriptionId: targetSubscriptionId,
      cancelAtPeriodEnd: true,
      cancellationReason: reason,
    });
  }

  getActivePriceId({ member }: { member: Partial<Member> | null | undefined }) {
    const activePrice = getMemberActivePrice({ member });
    if (activePrice) {
      return activePrice.id;
    }
    return null;
  }

  onConfirm(_event: React.SyntheticEvent, data: PlanChangeAnswers | string) {
    const { confirmationType } = this.state;
    if (confirmationType === 'cancel') {
      if (typeof data !== 'string') {
        throw new TypeError('Cancellation confirmation requires a reason');
      }
      return this.onCancelSubscriptionConfirmation(data);
    } else if (confirmationType === 'changePlan' || confirmationType === 'subscribe') {
      return this.onPlanCheckout(null, typeof data === 'string' ? undefined : data);
    }
  }

  override render() {
    const plans = this.prices;
    const { selectedPlan, showConfirmation, confirmationPlan, confirmationType, pendingOffer } =
      this.state;
    const { lastPage } = this.context;
    return (
      <>
        <div className="gh-portal-content">
          <BackButton hidden={!lastPage && !showConfirmation} onClick={() => this.onBack()} />
          <CloseButton />
          <Header
            confirmationType={confirmationType}
            pendingOffer={pendingOffer}
            showConfirmation={showConfirmation}
          />
          <PlansContainer
            {...{
              plans,
              selectedPlan,
              showConfirmation,
              confirmationPlan,
              confirmationType,
              pendingOffer,
            }}
            onAcceptRetentionOffer={() => this.onAcceptRetentionOffer()}
            onCancelSubscription={(data) => this.onCancelSubscription(data)}
            onConfirm={(event, data) => this.onConfirm(event, data)}
            onDeclineRetentionOffer={() => this.onDeclineRetentionOffer()}
            onPlanCheckout={(_e, name) => this.onPlanCheckout(name)}
            onPlanSelect={this.onPlanSelect}
          />
        </div>
      </>
    );
  }
}
