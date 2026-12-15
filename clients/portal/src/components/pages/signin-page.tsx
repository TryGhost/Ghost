import React from 'react';
import ActionButton from '../common/action-button';
import CloseButton from '../common/close-button';
// import SiteTitleBackButton from '../common/SiteTitleBackButton';
import AppContext from '../../app-context';
import InputForm from '../common/input-form';
import { validateInputForm } from '../../utils/form';
import { hasAvailablePrices, isSigninAllowed, isSignupAllowed } from '../../utils/helpers';
import InvitationIcon from '../../images/icons/invitation.svg?react';
import { t } from '../../utils/i18n';

type SigninPageState = {
  email: string;
  token: string | undefined;
  phonenumber?: string | undefined;
  errors?: { email?: string | null | undefined } | undefined;
};

type SigninInputField = React.ComponentProps<typeof InputForm>['fields'][number];

export default class SigninPage extends React.Component<object, SigninPageState> {
  static override contextType = AppContext;
  declare context: React.ContextType<typeof AppContext>;

  constructor(props: Record<string, never>) {
    super(props);
    this.state = {
      email: '',
      token: undefined,
    };
  }

  override componentDidMount() {
    const { member } = this.context;
    if (member) {
      this.context.doAction('switchPage', {
        page: 'accountHome',
      });
    }
  }

  handleSignin(e: React.SyntheticEvent | KeyboardEvent) {
    e.preventDefault();
    this.doSignin();
  }

  doSignin() {
    this.setState(
      (state) => {
        return {
          errors: validateInputForm({ fields: this.getInputFields({ state }) }),
        };
      },
      async () => {
        const { email, phonenumber, errors, token } = this.state;
        const { redirect } = this.context.pageData ?? {};
        const hasFormErrors = errors && Object.values(errors).filter((d) => !!d).length > 0;
        if (!hasFormErrors) {
          this.context.doAction('signin', { email, phonenumber, redirect, token });
        }
      },
    );
  }

  handleInputChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
    field: SigninInputField,
  ) {
    const value = e.target.value;
    switch (field.name) {
      case 'email':
        this.setState({ email: value });
        break;
      case 'phonenumber':
        this.setState({ phonenumber: value });
        break;
    }
  }

  onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // Handles submit on Enter press
    if (e.keyCode === 13) {
      this.handleSignin(e);
    }
  }

  getInputFields({ state }: { state: SigninPageState }) {
    const errors = state.errors || {};
    const fields = [
      {
        type: 'email',
        value: state.email,
        placeholder: t('jamie@example.com'),
        label: t('Email'),
        name: 'email',
        required: true,
        errorMessage: errors.email || '',
        autoFocus: true,
      },
      {
        type: 'text',
        value: state.phonenumber,
        placeholder: '+1 (123) 456-7890',
        // Doesn't need translation, hidden field
        label: 'Phone number',
        name: 'phonenumber',
        required: false,
        tabIndex: -1,
        autoComplete: 'off',
        hidden: true,
      },
    ];
    return fields;
  }

  renderSubmitButton() {
    const { action } = this.context;
    const isRunning = action === 'signin:running';
    let label = isRunning ? t('Sending login link...') : t('Continue');
    const disabled = isRunning ? true : false;
    if (action === 'signin:failed') {
      label = t('Retry');
    }
    return (
      <ActionButton
        brandColor={this.context.brandColor}
        dataTestId="signin"
        disabled={disabled}
        isRunning={isRunning}
        label={label}
        style={{ width: '100%' }}
        onClick={(e) => this.handleSignin(e)}
      />
    );
  }

  renderSignupMessage() {
    const { brandColor } = this.context;
    return (
      <div className="gh-portal-signup-message">
        <div>{t("Don't have an account?")}</div>
        <button
          className="gh-portal-btn gh-portal-btn-link"
          data-test-button="signup-switch"
          style={{ color: brandColor }}
          type="button"
          onClick={() => this.context.doAction('switchPage', { page: 'signup' })}
        >
          <span>{t('Sign up')}</span>
        </button>
      </div>
    );
  }

  renderForm() {
    const { site } = this.context;
    const isSignupAvailable = isSignupAllowed({ site }) && hasAvailablePrices({ site });

    if (!isSigninAllowed({ site })) {
      return (
        <section>
          <div className="gh-portal-section">
            <p
              className="gh-portal-members-disabled-notification"
              data-testid="members-disabled-notification-text"
            >
              {t('Memberships unavailable, contact the owner for access.')}
            </p>
          </div>
        </section>
      );
    }

    return (
      <section>
        <div className="gh-portal-section">
          <InputForm
            fields={this.getInputFields({ state: this.state })}
            onChange={(e, field) => this.handleInputChange(e, field)}
            onKeyDown={(e) => this.onKeyDown(e)}
          />
        </div>
        <footer className="gh-portal-signin-footer">
          {this.renderSubmitButton()}
          {isSignupAvailable && this.renderSignupMessage()}
        </footer>
      </section>
    );
  }

  renderSiteIcon() {
    const iconStyle: { backgroundImage?: string } = {};
    const { site } = this.context;
    const siteIcon = site.icon;

    if (siteIcon) {
      iconStyle.backgroundImage = `url(${siteIcon})`;
      return <img alt={this.context.site.title} className="gh-portal-signup-logo" src={siteIcon} />;
    } else if (!isSigninAllowed({ site })) {
      return <InvitationIcon className="gh-portal-icon gh-portal-icon-invitation" />;
    }
    return null;
  }

  renderSiteTitle() {
    const { site } = this.context;
    const siteTitle = site.title;

    if (!isSigninAllowed({ site })) {
      return <h1 className="gh-portal-main-title">{siteTitle}</h1>;
    } else {
      return <h1 className="gh-portal-main-title">{t('Sign in')}</h1>;
    }
  }

  renderFormHeader() {
    return (
      <header className="gh-portal-signin-header">
        {this.renderSiteIcon()}
        {this.renderSiteTitle()}
      </header>
    );
  }

  override render() {
    return (
      <>
        <CloseButton />
        <div className="gh-portal-logged-out-form-container">
          <div className="gh-portal-content signin">
            {this.renderFormHeader()}
            {this.renderForm()}
          </div>
        </div>
      </>
    );
  }
}
