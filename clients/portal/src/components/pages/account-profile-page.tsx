import React from 'react';
import AppContext from '../../app-context';
import MemberAvatar from '../common/member-gravatar';
import ActionButton from '../common/action-button';
import CloseButton from '../common/close-button';
import BackButton from '../common/back-button';
import InputForm from '../common/input-form';
import { validateInputForm } from '../../utils/form';
import { t } from '../../utils/i18n';
import MemberCustomFields from '../common/member-custom-fields';
import { changedCustomFields, customFieldTexts, fieldInput } from '../../utils/custom-fields';
import type { CustomFieldValue } from '../../utils/custom-fields';
import type { HeldMetafields } from '../../utils/tier-requirements';

type AccountProfileState = {
  name: string | null;
  email: string;
  metafields: Record<string, CustomFieldValue>;
  errors?: { name?: string | null; email?: string | null };
};

type ProfileInputField = {
  type: string;
  value: string;
  placeholder: string;
  label: string;
  name: string;
  required: boolean;
  errorMessage: string;
};

const heldCustom = (metafields: HeldMetafields | null | undefined) => {
  const held: HeldMetafields = metafields ?? {};
  const { custom } = held;
  return custom || {};
};

export default class AccountProfilePage extends React.Component<
  Record<string, never>,
  AccountProfileState
> {
  declare context: React.ContextType<typeof AppContext>;

  static override contextType = AppContext;

  constructor(props: Record<string, never>, context: React.ContextType<typeof AppContext>) {
    super(props, context);
    const { name = '', email = '', metafields } = context.member || {};
    this.state = {
      name,
      email,
      metafields: customFieldTexts(
        (context.customFields ?? []).map(fieldInput),
        heldCustom(metafields),
      ),
    };
  }

  override componentDidMount() {
    const { member } = this.context;
    if (!member) {
      this.context.doAction('switchPage', {
        page: 'signin',
      });
    }
  }

  handleSignout(e: React.SyntheticEvent) {
    e.preventDefault();
    this.context.doAction('signout');
  }

  onBack() {
    this.context.doAction('back');
  }

  onProfileSave(e: React.SyntheticEvent) {
    e.preventDefault();
    this.setState(
      (state) => {
        return {
          errors: validateInputForm({ fields: this.getInputFields({ state }) }),
        };
      },
      () => {
        const { member } = this.context;
        if (!member) {
          return;
        }
        const { email, name, errors } = this.state;
        const hasFormErrors = errors && Object.values(errors).filter((d) => !!d).length > 0;
        if (!hasFormErrors) {
          this.context.doAction('clearPopupNotification');
          const metafields = changedCustomFields(
            this.customFields(),
            this.state.metafields,
            heldCustom(member.metafields),
          );
          this.context.doAction('updateProfile', {
            email,
            name: name ?? undefined,
            ...(metafields ? { metafields } : {}),
          });
        }
      },
    );
  }

  renderSaveButton() {
    const isRunning = this.context.action === 'updateProfile:running';
    let label = t('Save');
    if (this.context.action === 'updateProfile:failed') {
      label = t('Retry');
    }
    const disabled = isRunning ? true : false;
    return (
      <ActionButton
        brandColor={this.context.brandColor}
        dataTestId={'save-button'}
        disabled={disabled}
        isRunning={isRunning}
        label={label}
        style={{ width: '100%' }}
        onClick={(e) => this.onProfileSave(e)}
      />
    );
  }

  renderDeleteAccountButton() {
    return (
      <div role="button" style={{ cursor: 'pointer', color: 'red' }}>
        {t('Delete account')}
      </div>
    );
  }

  renderAccountFooter() {
    return <footer className="gh-portal-action-footer">{this.renderSaveButton()}</footer>;
  }

  renderHeader() {
    return (
      <header className="gh-portal-detail-header">
        <BackButton
          brandColor={this.context.brandColor}
          hidden={!this.context.lastPage}
          onClick={() => this.onBack()}
        />
        <h3 className="gh-portal-main-title">{t('Account settings')}</h3>
      </header>
    );
  }

  renderUserAvatar() {
    const avatarImg = this.context.member && this.context.member.avatar_image;

    const avatarContainerStyle: React.CSSProperties = {
      position: 'relative',
      display: 'flex',
      width: '64px',
      height: '64px',
      marginBottom: '6px',
      borderRadius: '100%',
      boxShadow: '0 0 0 3px #fff',
      border: '1px solid gray',
      overflow: 'hidden',
      justifyContent: 'center',
      alignItems: 'center',
    };

    return (
      <div style={avatarContainerStyle}>
        <MemberAvatar
          gravatar={avatarImg}
          style={{ userIcon: { color: 'black', width: '56px', height: '56px' } }}
        />
      </div>
    );
  }

  handleInputChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
    field: { name: string },
  ) {
    const value = e.target.value;
    if (field.name === 'name') {
      this.setState({ name: value });
    } else if (field.name === 'email') {
      this.setState({ email: value });
    }
  }

  handleCustomFieldChange(field: { key: string }, value: CustomFieldValue) {
    this.setState(({ metafields }) => ({
      metafields: { ...metafields, [field.key]: value },
    }));
  }

  /** The fields the publisher has opened to members. */
  customFields() {
    return (this.context.customFields ?? []).map(fieldInput);
  }

  getInputFields({
    state,
    fieldNames,
  }: {
    state: AccountProfileState;
    fieldNames?: string[];
  }): ProfileInputField[] {
    const errors = state.errors || {};
    const fields = [
      {
        type: 'text',
        value: state.name ?? '',
        placeholder: t('Jamie Larson'),
        label: t('Name'),
        name: 'name',
        required: false,
        errorMessage: errors.name || '',
      },
      {
        type: 'email',
        value: state.email,
        placeholder: t('jamie@example.com'),
        label: t('Email'),
        name: 'email',
        required: true,
        errorMessage: errors.email || '',
      },
    ];
    if (fieldNames && fieldNames.length > 0) {
      return fields.filter((f) => {
        return fieldNames.includes(f.name);
      });
    }
    return fields;
  }

  onKeyDown(e: React.KeyboardEvent) {
    // Handles submit on Enter press
    if (e.keyCode === 13) {
      this.onProfileSave(e);
    }
  }

  renderProfileData() {
    const customFields = this.customFields();
    return (
      <div className="gh-portal-section">
        <InputForm
          fields={this.getInputFields({ state: this.state })}
          onChange={(e, field) => this.handleInputChange(e, field)}
          onKeyDown={(e) => this.onKeyDown(e)}
        />
        {customFields.length > 0 && (
          <MemberCustomFields
            errors={this.context.fieldErrors || {}}
            fields={customFields}
            values={this.state.metafields}
            onChange={(field, value) => this.handleCustomFieldChange(field, value)}
            onKeyDown={(e) => this.onKeyDown(e)}
          />
        )}
      </div>
    );
  }

  override render() {
    const { member } = this.context;
    if (!member) {
      return null;
    }
    return (
      <>
        <div className="gh-portal-content with-footer">
          {this.renderHeader()}
          <CloseButton />
          <div className="gh-portal-section">{this.renderProfileData()}</div>
        </div>
        {this.renderAccountFooter()}
      </>
    );
  }
}
