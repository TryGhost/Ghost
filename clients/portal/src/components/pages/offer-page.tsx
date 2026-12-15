import React from 'react';
import ActionButton from '../common/action-button';
import AppContext from '../../app-context';
import CheckmarkIcon from '../../images/icons/checkmark.svg?react';
import CloseButton from '../common/close-button';
import InputForm from '../common/input-form';
import {
  getCurrencySymbol,
  getProductFromId,
  getUpdatedOfferPrice,
  formatPrice,
  hasMultipleNewsletters,
} from '../../utils/helpers';
import { validateInputForm } from '../../utils/form';
import { interceptAnchorClicks } from '../../utils/links';
import { sanitizeHtml } from '../../utils/sanitize-html';
import NewsletterSelectionPage from './newsletter-selection-page';
import type { NewsletterStepData } from './newsletter-selection-page';
import { t } from '../../utils/i18n';
import type { InputFieldProps } from '../common/input-field';
import { translateCadence } from '../../utils/helpers';
import type { PageData } from '../../types/navigation';
import type { PricedProduct } from '../../types/site';

export const OfferPageStyles = () => {
  return `
.gh-portal-offer {
    padding-bottom: 0;
    overflow: unset;
    max-height: unset;
}

.gh-portal-offer-container {
    display: flex;
    flex-direction: column;
}

.gh-portal-plans-container.offer {
    justify-content: space-between;
    border-color: var(--grey12);
    border-top: none;
    border-top-left-radius: 0;
    border-top-right-radius: 0;
    padding: 12px 16px;
    font-size: 1.3rem;
}

.gh-portal-offer-bar {
    position: relative;
    padding: 26px 28px 28px;
    margin-bottom: 24px;
    /*border: 1px dashed var(--brandcolor);*/
    background-image: url("data:image/svg+xml,%3csvg width='100%25' height='99.9%25' xmlns='http://www.w3.org/2000/svg'%3e%3crect width='100%25' height='100%25' fill='none' stroke='%23C3C3C3' stroke-width='3' stroke-dasharray='3%2c 9' stroke-dashoffset='0' stroke-linecap='square'/%3e%3c/svg%3e");
    background-color: var(--white);
    border-radius: 6px;
}

.gh-portal-offer-title {
    display: flex;
    justify-content: space-between;
    align-items: center;
}

.gh-portal-offer-title h4 {
    font-size: 1.8rem;
    margin: 0 110px 0 0;
    width: 100%;
}
html[dir="rtl"] .gh-portal-offer-title h4 {
    margin: 0 0 0 110px;
}

.gh-portal-offer-title h4.placeholder {
    opacity: 0.4;
}

.gh-portal-offer-bar .gh-portal-discount-label {
    position: absolute;
    top: 23px;
    right: 25px;
}

.gh-portal-offer-bar p {
    padding-bottom: 0;
    margin: 12px 0 0;
}

.gh-portal-offer-title h4 + p {
    margin: 12px 0 0;
}

.gh-portal-offer-details .gh-portal-plan-name,
.gh-portal-offer-details p {
    margin-inline-end: 8px;
}

.gh-portal-offer .footnote {
    font-size: 1.35rem;
    color: var(--grey8);
    margin: 4px 0 0;
}

.offer .gh-portal-product-card {
    max-width: unset;
    min-height: 0;
}

.offer .gh-portal-product-card .gh-portal-product-card-pricecontainer:not(.offer-type-trial) {
    margin-top: 0px;
}

.offer .gh-portal-product-card-header {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
}

.gh-portal-offer-oldprice {
    display: flex;
    position: relative;
    font-size: 1.8rem;
    font-weight: 300;
    color: var(--grey8);
    line-height: 1;
    white-space: nowrap;
    margin: 16px 0 4px;
}

.gh-portal-offer-oldprice:after {
    position: absolute;
    display: block;
    content: "";
    left: 0;
    top: 50%;
    right: 0;
    height: 1px;
    background: var(--grey8);
}

.gh-portal-offer-details p {
    margin-bottom: 12px;
}

.offer .after-trial-amount {
    margin-bottom: 0;
}

.offer .trial-duration {
    margin-top: 16px;
}

.gh-portal-cancel {
    white-space: nowrap;
}

.gh-portal-offer .gh-portal-signup-terms-wrapper {
    margin: 8px auto 16px;
}

.gh-portal-offer .gh-portal-signup-terms.gh-portal-error {
    margin: 0;
}
    `;
};

type FormErrors = {
  email?: string | null | undefined;
  name?: string | null | undefined;
  checkbox?: string | boolean | null | undefined;
  [field: string]: string | boolean | null | undefined;
};

type OfferInputField = React.ComponentProps<typeof InputForm>['fields'][number] & {
  type: string;
  value: string;
  required: boolean;
};

type UpdatedOfferPrice = ReturnType<typeof getUpdatedOfferPrice>;

type OfferPageState = {
  name: string;
  email: string;
  plan: string;
  termsCheckboxChecked: boolean;
  errors?: FormErrors;
  phonenumber?: string | undefined;
} & (
  | { showNewsletterSelection: false; pageData?: NewsletterStepData }
  | { showNewsletterSelection: true; pageData: NewsletterStepData }
);

type OfferPageContext = React.ContextType<typeof AppContext>;
type OfferPrice = PricedProduct['monthlyPrice'];

export default class OfferPage extends React.Component<object, OfferPageState> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;

  constructor(props: Record<string, never>, context: OfferPageContext) {
    super(props, context);
    this.state = {
      name: context?.member?.name || '',
      email: context?.member?.email || '',
      plan: 'free',
      showNewsletterSelection: false,
      termsCheckboxChecked: false,
    };
  }

  getFormErrors(state: OfferPageState) {
    const checkboxRequired =
      this.context.site.portal_signup_checkbox_required &&
      this.context.site.portal_signup_terms_html;
    const checkboxError = checkboxRequired && !state.termsCheckboxChecked;

    return {
      ...validateInputForm({ fields: this.getInputFields({ state }) }),
      checkbox: checkboxError,
    };
  }

  getInputFields({ state, fieldNames }: { state: OfferPageState; fieldNames?: string[] }) {
    const { portal_name: portalName } = this.context.site;
    const { member } = this.context;
    const errors = state.errors || {};
    const fields: OfferInputField[] = [
      {
        type: 'email',
        value: member?.email || state.email,
        placeholder: t('jamie@example.com'),
        label: t('Email'),
        name: 'email',
        disabled: !!member,
        required: true,
        tabIndex: 2,
        errorMessage: errors.email || '',
      },
    ];

    /** Show Name field if portal option is set*/
    let showNameField = !!portalName;

    /** Hide name field for logged in member if empty */
    if (!!member && !member?.name) {
      showNameField = false;
    }

    if (showNameField) {
      fields.unshift({
        type: 'text',
        value: member?.name || state.name,
        placeholder: t('Jamie Larson'),
        label: t('Name'),
        name: 'name',
        disabled: !!member,
        required: true,
        tabIndex: 1,
        errorMessage: errors.name || '',
      });
    }
    const firstField = fields[0];
    if (firstField) {
      firstField.autoFocus = true;
    }
    if (fieldNames && fieldNames.length > 0) {
      return fields.filter((f) => {
        return fieldNames.includes(f.name);
      });
    }
    return fields;
  }

  renderSignupTerms() {
    const { site } = this.context;
    if (site.portal_signup_terms_html === null || site.portal_signup_terms_html === '') {
      return null;
    }

    const handleCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      this.setState({
        termsCheckboxChecked: e.target.checked,
      });
    };

    const termsText = (
      <div
        dangerouslySetInnerHTML={{ __html: sanitizeHtml(site.portal_signup_terms_html ?? '') }}
        className="gh-portal-signup-terms-content"
      ></div>
    );

    const signupTerms = site.portal_signup_checkbox_required ? (
      <label>
        <input
          checked={!!this.state.termsCheckboxChecked}
          required={true}
          type="checkbox"
          onChange={handleCheckboxChange}
        />
        <span className="checkbox"></span>
        {termsText}
      </label>
    ) : (
      termsText
    );

    const errorClassName = this.state.errors?.checkbox ? 'gh-portal-error' : '';

    const className = `gh-portal-signup-terms ${errorClassName}`;

    return (
      <div className={className} onClick={interceptAnchorClicks}>
        {signupTerms}
      </div>
    );
  }

  onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // Handles submit on Enter press
    if (e.keyCode === 13) {
      this.handleSignup(e);
    }
  }

  handleSignup(e: React.SyntheticEvent) {
    e.preventDefault();
    const { pageData: offer, site, member } = this.context;
    if (!offer?.tier) {
      return null;
    }
    const product = getProductFromId({ site, productId: offer.tier.id });
    if (!product) {
      throw new TypeError('The offer tier needs a matching product');
    }
    const price = offer.cadence === 'month' ? product.monthlyPrice : product.yearlyPrice;
    this.setState(
      (state) => {
        return {
          errors: this.getFormErrors(state),
        };
      },
      () => {
        const { doAction } = this.context;
        const { name, email, phonenumber, errors } = this.state;
        const hasFormErrors = errors && Object.values(errors).filter((d) => !!d).length > 0;
        if (!hasFormErrors) {
          const signupData = {
            name,
            email,
            plan: price?.id,
            offerId: offer?.id,
            phonenumber,
          };
          // Logged-in members are upgrading and already have newsletter preferences,
          // so they skip the newsletter selection step that new signups see.
          if (hasMultipleNewsletters({ site }) && !member) {
            this.setState({
              showNewsletterSelection: true,
              pageData: signupData,
              errors: {},
            });
          } else {
            doAction('signup', signupData);
            this.setState({
              errors: {},
            });
          }
        }
      },
    );
    return null;
  }

  handleInputChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
    field: InputFieldProps,
  ) {
    const value = e.target.value;
    switch (field.name) {
      case 'name':
        this.setState({ name: value });
        break;
      case 'email':
        this.setState({ email: value });
        break;
    }
  }

  renderSiteLogo() {
    const { site } = this.context;

    const siteLogo = site.icon;

    const logoStyle: React.CSSProperties = {};

    if (siteLogo) {
      logoStyle.backgroundImage = `url(${siteLogo})`;
      return <img alt={site.title} className="gh-portal-signup-logo" src={siteLogo} />;
    }
    return null;
  }

  renderFormHeader() {
    const { site } = this.context;
    const siteTitle = site.title || '';
    return (
      <header className="gh-portal-signup-header">
        {this.renderSiteLogo()}
        <h2 className="gh-portal-main-title">{siteTitle}</h2>
      </header>
    );
  }

  renderForm() {
    const { state } = this;
    const fields = this.getInputFields({ state });

    if (state.showNewsletterSelection) {
      return (
        <NewsletterSelectionPage
          pageData={state.pageData}
          onBack={() => {
            this.setState({
              showNewsletterSelection: false,
            });
          }}
        />
      );
    }

    return (
      <section>
        <div className="gh-portal-section">
          <InputForm
            fields={fields}
            onChange={(e, field) => this.handleInputChange(e, field)}
            onKeyDown={(e) => this.onKeyDown(e)}
          />
        </div>
      </section>
    );
  }

  renderSubmitButton({ offer }: { offer: PageData }) {
    const { action, brandColor } = this.context;
    let label = t('Continue');

    if (offer.type === 'trial') {
      label = t('Start {amount}-day free trial', { amount: offer.amount });
    }

    let isRunning = false;
    if (action === 'signup:running') {
      label = t('Sending...');
      isRunning = true;
    }
    if (action === 'signup:failed') {
      label = t('Retry');
    }

    const disabled = action === 'signup:running' ? true : false;
    return (
      <ActionButton
        brandColor={brandColor}
        classes={'sticky bottom'}
        disabled={disabled}
        isRunning={isRunning}
        label={label}
        style={{ width: '100%' }}
        tabIndex={3}
        onClick={(e) => this.handleSignup(e)}
      />
    );
  }

  renderLoginMessage({ offer }: { offer: PageData }) {
    const { member } = this.context;
    if (member) {
      return null;
    }
    const { brandColor, doAction, site } = this.context;
    const redirect = new URL(`#/portal/offers/${offer.id}`, site.url).href;
    return (
      <div className="gh-portal-signup-message">
        <div>{t('Already a member?')}</div>
        <button
          className="gh-portal-btn gh-portal-btn-link"
          style={{ color: brandColor }}
          type="button"
          onClick={() => doAction('switchPage', { page: 'signin', pageData: { redirect } })}
        >
          <span>{t('Sign in')}</span>
        </button>
      </div>
    );
  }

  renderOfferTag({ offer }: { offer: PageData }) {
    const { amount, currency } = offer;
    if (amount !== undefined && amount <= 0) {
      return <></>;
    }

    if (offer.type === 'fixed') {
      return (
        <h5 className="gh-portal-discount-label" data-testid="offer-discount-label">
          {t('{amount} off', {
            amount: `${getCurrencySymbol(currency)}${formatPrice(Number(amount) / 100, this.context.site?.locale)}`,
          })}
        </h5>
      );
    }

    if (offer.type === 'trial') {
      return (
        <h5 className="gh-portal-discount-label" data-testid="offer-discount-label">
          {t('{amount} days free', { amount: offer.amount })}
        </h5>
      );
    }

    return (
      <h5 className="gh-portal-discount-label" data-testid="offer-discount-label">
        {t('{amount} off', { amount: offer.amount + '%' })}
      </h5>
    );
  }

  renderBenefits({ product }: { product: PricedProduct }) {
    const benefits = product.benefits || [];
    if (!benefits?.length) {
      return;
    }
    const benefitsUI = benefits.map((benefit, idx) => {
      return (
        <div key={`${benefit.name}-${idx}`} className="gh-portal-product-benefit">
          <CheckmarkIcon aria-hidden="true" className="gh-portal-benefit-checkmark" />
          <div className="gh-portal-benefit-title">{benefit.name}</div>
        </div>
      );
    });
    return <div className="gh-portal-product-benefits">{benefitsUI}</div>;
  }

  getOriginalPrice({ offer, product }: { offer: PageData; product: PricedProduct }) {
    const price = offer.cadence === 'month' ? product.monthlyPrice : product.yearlyPrice;
    const originalAmount = formatPrice(price.amount / 100, this.context.site?.locale);
    return `${getCurrencySymbol(price.currency)}${originalAmount}/${translateCadence(offer.cadence)}`;
  }

  getOffAmount({ offer }: { offer: PageData }) {
    if (offer.type === 'fixed') {
      const { amount, currency } = offer;
      return `${getCurrencySymbol(currency)}${formatPrice(Number(amount) / 100, this.context.site?.locale)}`;
    } else if (offer.type === 'percent') {
      return `${offer.amount}%`;
    } else if (offer.type === 'trial') {
      return offer.amount;
    }
    return '';
  }

  renderOfferMessage({ offer, product }: { offer: PageData; product: PricedProduct }) {
    const offerMessages = {
      forever: t(`{amount} off forever.`, {
        amount: this.getOffAmount({ offer }),
      }),
      firstPeriod: t(`{amount} off for first {period}.`, {
        amount: this.getOffAmount({ offer }),
        period: translateCadence(offer.cadence),
      }),
      firstNMonths: t(`{amount} off for first {number} months.`, {
        amount: this.getOffAmount({ offer }),
        number: offer.duration_in_months || '',
      }),
    };

    const originalPrice = this.getOriginalPrice({ offer, product });
    const renewsLabel = t(`Renews at {price}.`, { price: originalPrice });

    let offerLabel = '';
    let useRenewsLabel = false;
    const discountDuration = offer.duration;
    if (discountDuration === 'once') {
      offerLabel = offerMessages.firstPeriod;
      useRenewsLabel = true;
    } else if (discountDuration === 'forever') {
      offerLabel = offerMessages.forever;
    } else if (discountDuration === 'repeating') {
      const durationInMonths = offer.duration_in_months || '';
      if (durationInMonths === 1) {
        offerLabel = offerMessages.firstPeriod;
      } else {
        offerLabel = offerMessages.firstNMonths;
      }
      useRenewsLabel = true;
    }
    if (discountDuration === 'trial') {
      return (
        <p className="footnote" data-testid="offer-message">
          {t('Try free for {amount} days, then {originalPrice}.', {
            amount: offer.amount,
            originalPrice,
          })}{' '}
          <span className="gh-portal-cancel">{t('Cancel anytime.')}</span>
        </p>
      );
    }
    return (
      <p className="footnote" data-testid="offer-message">
        {offerLabel} {useRenewsLabel ? renewsLabel : ''}
      </p>
    );
  }

  renderProductLabel({ product, offer }: { product: PricedProduct; offer: PageData }) {
    return (
      <h4 className="gh-portal-plan-name">
        {product.name} - {offer.cadence === 'month' ? t('Monthly') : t('Yearly')}
      </h4>
    );
  }

  renderUpdatedTierPrice({
    offer,
    currencyClass,
    updatedPrice,
    price,
  }: {
    offer: PageData;
    currencyClass: string;
    updatedPrice: UpdatedOfferPrice;
    price: OfferPrice;
  }) {
    if (offer.type === 'trial') {
      return (
        <div className="gh-portal-product-card-pricecontainer offer-type-trial">
          <div className="gh-portal-product-price" data-testid="offer-updated-price">
            <span className={'currency-sign ' + currencyClass}>
              {getCurrencySymbol(price.currency)}
            </span>
            <span className="amount">{formatPrice(updatedPrice, this.context.site?.locale)}</span>
          </div>
        </div>
      );
    }
    return (
      <div className="gh-portal-product-card-pricecontainer">
        <div className="gh-portal-product-price" data-testid="offer-updated-price">
          <span className={'currency-sign ' + currencyClass}>
            {getCurrencySymbol(price.currency)}
          </span>
          <span className="amount">{formatPrice(updatedPrice, this.context.site?.locale)}</span>
        </div>
      </div>
    );
  }

  renderOldTierPrice({ offer, price }: { offer: PageData; price: OfferPrice }) {
    if (offer.type === 'trial') {
      return null;
    }
    return (
      <div className="gh-portal-offer-oldprice">
        {getCurrencySymbol(price.currency)}{' '}
        {formatPrice(price.amount / 100, this.context.site?.locale)}
      </div>
    );
  }

  renderProductCard({
    product,
    offer,
    currencyClass,
    updatedPrice,
    price,
    benefits,
  }: {
    product: PricedProduct;
    offer: PageData;
    currencyClass: string;
    updatedPrice: UpdatedOfferPrice;
    price: OfferPrice;
    benefits: NonNullable<PricedProduct['benefits']>;
  }) {
    if (this.state.showNewsletterSelection) {
      return null;
    }
    return (
      <>
        <div className="gh-portal-product-card top">
          <div className="gh-portal-product-card-header">
            <h4 className="gh-portal-product-name">
              {product.name} - {offer.cadence === 'month' ? t('Monthly') : t('Yearly')}
            </h4>
            {this.renderOldTierPrice({ offer, price })}
            {this.renderUpdatedTierPrice({ offer, currencyClass, updatedPrice, price })}
            {this.renderOfferMessage({ offer, product })}
          </div>
        </div>

        <div>
          <div className="gh-portal-product-card bottom">
            <div className="gh-portal-product-card-detaildata">
              {product.description ? (
                <div className="gh-portal-product-description">{product.description}</div>
              ) : (
                ''
              )}
              {benefits.length ? this.renderBenefits({ product }) : ''}
            </div>
          </div>

          <div className="gh-portal-btn-container sticky m32">
            <div className="gh-portal-signup-terms-wrapper">{this.renderSignupTerms()}</div>
            {this.renderSubmitButton({ offer })}
          </div>
          {this.renderLoginMessage({ offer })}
        </div>
      </>
    );
  }

  override render() {
    const { pageData: offer, site } = this.context;
    if (!offer || !offer.tier) {
      return null;
    }
    const product = getProductFromId({ site, productId: offer.tier.id });
    if (!product) {
      return null;
    }
    const price = offer.cadence === 'month' ? product.monthlyPrice : product.yearlyPrice;
    const updatedPrice = getUpdatedOfferPrice({ offer, price });
    const benefits = product.benefits || [];

    const currencyClass = getCurrencySymbol(price.currency).length > 1 ? 'long' : '';

    return (
      <>
        <div className="gh-portal-content gh-portal-offer">
          <CloseButton />
          {this.renderFormHeader()}

          <div className="gh-portal-offer-bar">
            <div className="gh-portal-offer-title">
              {offer.display_title ? (
                <h4 data-testid="offer-title">{offer.display_title}</h4>
              ) : (
                <h4 className="placeholder" data-testid="offer-title">
                  {t('Black Friday')}
                </h4>
              )}
              {this.renderOfferTag({ offer })}
            </div>
            {offer.display_description ? <p>{offer.display_description}</p> : ''}
          </div>

          {this.renderForm()}
          {this.renderProductCard({ product, offer, currencyClass, updatedPrice, price, benefits })}
        </div>
      </>
    );
  }
}
