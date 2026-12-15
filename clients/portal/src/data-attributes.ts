/* eslint-disable no-console */
import { getCheckoutSessionDataFromPlanAttribute, getUrlHistory } from './utils/helpers';
import { HumanReadableError, chooseBestErrorMessage } from './utils/errors';
import { t } from './utils/i18n';
import { fetchWithEdgeChallenge } from './utils/edge-challenge';
import type { InboxLinks } from './utils/api';
import type { Member } from './types/member';
import type { Offer } from './types/offer';
import type { ActionData, DoAction } from './types/portal-action';
import type { Site } from './types/site';

/** An element that shows an error message, found by `[data-members-error]`. */
export type ErrorElement = { innerText: string };

/** An input whose value the form handler reads. */
type ValueField = { value: string };

/** The submit event of a `[data-members-form]` form, as far as the handler reads it. */
export type FormSubmitEvent = {
  preventDefault(): void;
  target: {
    querySelector(selector: string): ValueField | null | undefined;
    querySelectorAll(selector: string): ArrayLike<ValueField> | undefined;
  };
};

/** A `[data-members-form]` form, as far as the handler reads it. */
export type MembersForm = Pick<HTMLFormElement, 'addEventListener' | 'removeEventListener'> & {
  classList: Pick<DOMTokenList, 'add' | 'remove'>;
  dataset: {
    membersForm?: string | undefined;
    membersAutoredirect?: string | undefined;
    membersOtc?: string | undefined;
  };
};

export type FormSubmitHandlerOptions = {
  event: FormSubmitEvent;
  form: MembersForm;
  errorEl?: ErrorElement | null | undefined;
  siteUrl: string;
  submitHandler: EventListener;
  doAction?:
    | ((
        action: 'startSigninOTCFromCustomForm',
        data: ActionData<'startSigninOTCFromCustomForm'>,
      ) => unknown)
    | undefined;
  captureException?: ((error: unknown) => unknown) | undefined;
};

/** A `[data-members-plan]` element, as far as the handler reads it. */
export type PlanElement = Pick<HTMLElement, 'addEventListener' | 'removeEventListener'> & {
  classList: Pick<DOMTokenList, 'add' | 'remove'>;
  dataset: {
    membersPlan: string;
    membersSuccess?: string | undefined;
    membersCancel?: string | undefined;
  };
};

export type PlanClickHandlerOptions = {
  event: { preventDefault(): void };
  el: PlanElement;
  errorEl?: ErrorElement | null | undefined;
  siteUrl: string;
  site: Site | null | undefined;
  member?: Member | null | undefined;
  clickHandler: EventListener;
};

export type HandleDataAttributesOptions = {
  siteUrl?: string | undefined;
  site?: Site | undefined;
  member?: Member | null | undefined;
  offers?: Pick<Offer, 'redemption_type'>[] | null | undefined;
  doAction?: DoAction | undefined;
  captureException?: ((error: unknown) => unknown) | undefined;
};

type MagicLinkRequestBody = {
  email: string | undefined;
  emailType: string | undefined;
  labels: string[];
  name: string | undefined;
  autoRedirect: boolean;
  includeOTC?: boolean;
  urlHistory?: unknown[];
  newsletters?: { name: string }[];
};

function readProperty(value: unknown, key: string): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? Reflect.get(value, key)
    : undefined;
}

function readInboxLinks(value: unknown): InboxLinks | undefined {
  const desktop = readProperty(value, 'desktop');
  const android = readProperty(value, 'android');
  const provider = readProperty(value, 'provider');
  if (typeof desktop !== 'string' || typeof android !== 'string') {
    return undefined;
  }
  switch (provider) {
    case 'gmail':
    case 'yahoo':
    case 'outlook':
    case 'proton':
    case 'icloud':
    case 'hey':
    case 'aol':
    case 'mailru':
      return { desktop, android, provider };
    default:
      return undefined;
  }
}

function displayErrorIfElementExists(errorEl: ErrorElement | null | undefined, message: string) {
  if (errorEl) {
    errorEl.innerText = message;
  }
}

function handleError(
  error: Parameters<typeof chooseBestErrorMessage>[0],
  form: Pick<MembersForm, 'classList'>,
  errorEl: ErrorElement | null | undefined,
) {
  form.classList.add('error');
  const defaultMessage = t('There was an error sending the email, please try again');
  displayErrorIfElementExists(errorEl, chooseBestErrorMessage(error, defaultMessage));
}

export async function formSubmitHandler({
  event,
  form,
  errorEl,
  siteUrl,
  submitHandler,
  doAction,
  captureException,
}: FormSubmitHandlerOptions) {
  form.removeEventListener('submit', submitHandler);
  event.preventDefault();
  if (errorEl) {
    errorEl.innerText = '';
  }
  form.classList.remove('success', 'invalid', 'error');
  const emailInput = event.target.querySelector('input[data-members-email]');
  const nameInput = event.target.querySelector('input[data-members-name]');
  const autoRedirect = form?.dataset?.membersAutoredirect || 'true';
  const email = emailInput?.value;
  const name = (nameInput?.value || '').trim() || undefined;
  let emailType: string | undefined = undefined;
  const labels: string[] = [];
  const newsletters: { name: string }[] = [];

  const labelInputs = event.target.querySelectorAll('input[data-members-label]') || [];
  for (const labelInput of Array.from(labelInputs)) {
    labels.push(labelInput.value);
  }

  const newsletterInputs =
    event.target.querySelectorAll(
      'input[type=hidden][data-members-newsletter], input[type=checkbox][data-members-newsletter]:checked, input[type=radio][data-members-newsletter]:checked',
    ) || [];
  for (const newsletterInput of Array.from(newsletterInputs)) {
    newsletters.push({ name: newsletterInput.value });
  }

  if (form.dataset.membersForm) {
    emailType = form.dataset.membersForm;
  }

  const wantsOTC = emailType === 'signin' && form?.dataset?.membersOtc === 'true';

  form.classList.add('loading');
  const urlHistory = getUrlHistory();
  const reqBody: MagicLinkRequestBody = {
    email,
    emailType,
    labels,
    name,
    autoRedirect: autoRedirect === 'true',
  };
  if (wantsOTC) {
    reqBody.includeOTC = true;
  }
  if (urlHistory) {
    reqBody.urlHistory = urlHistory;
  }
  if (newsletterInputs.length > 0) {
    reqBody.newsletters = newsletters;
  } else {
    // If there was only check-able newsletter inputs in the form, but none were checked, set reqBody.newsletters
    // to an empty array so that the member is not signed up to the default newsletters
    const checkableNewsletterInputs =
      event.target.querySelectorAll('input[type=checkbox][data-members-newsletter]') || [];

    if (checkableNewsletterInputs.length > 0) {
      reqBody.newsletters = [];
    }
  }

  try {
    const integrityTokenRes = await fetchWithEdgeChallenge(
      `${siteUrl}/members/api/integrity-token/`,
      {
        method: 'GET',
      },
    );
    const integrityToken = await integrityTokenRes.text();

    const magicLinkRes = await fetchWithEdgeChallenge(`${siteUrl}/members/api/send-magic-link/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...reqBody, integrityToken }),
    });

    if (magicLinkRes.ok) {
      form.classList.add('success');

      let responseBody: unknown;
      if (wantsOTC) {
        try {
          responseBody = await magicLinkRes.clone().json();
        } catch (e) {
          responseBody = undefined;
        }
      }

      const otcRef = readProperty(responseBody, 'otc_ref');
      if (typeof otcRef === 'string' && otcRef && typeof doAction === 'function') {
        try {
          doAction('startSigninOTCFromCustomForm', {
            email: (email || '').trim(),
            otcRef,
            inboxLinks: readInboxLinks(readProperty(responseBody, 'inboxLinks')),
          });
        } catch (e) {
          console.error(e);
          captureException?.(e);
        }
      }
    } else {
      const e = await HumanReadableError.fromApiResponse(magicLinkRes);
      const errorMessage = chooseBestErrorMessage(e, t('Failed to send magic link email'));
      displayErrorIfElementExists(errorEl, errorMessage);
      form.classList.add('error'); // Ensure error state is set here
    }
  } catch (err) {
    handleError(err, form, errorEl);
  } finally {
    // Always let the visitor submit again, including after a network error or a blocked or
    // failed bot challenge
    form.addEventListener('submit', submitHandler);
    form.classList.remove('loading');
  }
}

export function planClickHandler({
  event,
  el,
  errorEl,
  siteUrl,
  site,
  member,
  clickHandler,
}: PlanClickHandlerOptions) {
  el.removeEventListener('click', clickHandler);
  event.preventDefault();
  const plan = el.dataset.membersPlan;
  const requestData = getCheckoutSessionDataFromPlanAttribute(site, plan.toLowerCase());
  const successUrl = el.dataset.membersSuccess;
  const cancelUrl = el.dataset.membersCancel;
  let checkoutSuccessUrl: string | undefined;
  let checkoutCancelUrl: string | undefined;

  if (successUrl) {
    checkoutSuccessUrl = new URL(successUrl, window.location.href).href;
  }

  if (cancelUrl) {
    checkoutCancelUrl = new URL(cancelUrl, window.location.href).href;
  }

  if (errorEl) {
    errorEl.innerText = '';
  }
  el.classList.add('loading');
  const metadata: { checkoutType?: string; urlHistory?: unknown[] } = member
    ? {
        checkoutType: 'upgrade',
      }
    : {};
  const urlHistory = getUrlHistory();

  if (urlHistory) {
    metadata.urlHistory = urlHistory;
  }

  return fetch(`${siteUrl}/members/api/session`, {
    credentials: 'same-origin',
  })
    .then(function (res) {
      if (!res.ok) {
        return null;
      }
      return res.text();
    })
    .then(function (identity) {
      return fetch(`${siteUrl}/members/api/create-stripe-checkout-session/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...requestData,
          identity,
          successUrl: checkoutSuccessUrl,
          cancelUrl: checkoutCancelUrl,
          metadata,
        }),
      }).then(function (res) {
        if (!res.ok) {
          throw new Error(t('Could not create Stripe checkout session'));
        }
        return res.json();
      });
    })
    .then(function (responseBody: unknown) {
      const url = readProperty(responseBody, 'url');
      if (typeof url === 'string' && url) {
        return window.location.assign(url);
      }
      const publicKey = readProperty(responseBody, 'publicKey');
      const sessionId = readProperty(responseBody, 'sessionId');
      if (typeof publicKey !== 'string' || typeof sessionId !== 'string') {
        throw new Error(t('Could not create Stripe checkout session'));
      }
      if (!window.Stripe) {
        throw new TypeError('window.Stripe is not a function');
      }
      const stripe = window.Stripe(publicKey);
      return stripe
        .redirectToCheckout({
          sessionId,
        })
        .then(function (redirectResult) {
          if (redirectResult.error) {
            throw new Error(redirectResult.error.message);
          }
        });
    })
    .catch(function (err) {
      console.error(err);
      el.addEventListener('click', clickHandler);
      el.classList.remove('loading');
      if (errorEl) {
        errorEl.innerText = err.message;
      }
      el.classList.add('error');
    });
}

export function handleDataAttributes({
  siteUrl: givenSiteUrl,
  site = {},
  member,
  offers = [],
  doAction,
  captureException,
}: HandleDataAttributesOptions = {}) {
  if (!givenSiteUrl) {
    return;
  }

  const siteUrl = givenSiteUrl.replace(/\/$/, '');
  Array.prototype.forEach.call(
    document.querySelectorAll('form[data-members-form]'),
    function (form: HTMLFormElement) {
      const errorEl = form.querySelector<HTMLElement>('[data-members-error]');
      function submitHandler(event: Event) {
        formSubmitHandler({
          event: { preventDefault: () => event.preventDefault(), target: form },
          errorEl,
          form,
          siteUrl,
          submitHandler,
          doAction,
          captureException,
        });
      }
      form.addEventListener('submit', submitHandler);
    },
  );

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-plan]'),
    function (el: HTMLElement & PlanElement) {
      const errorEl = el.querySelector<HTMLElement>('[data-members-error]');
      function clickHandler(event: Event) {
        planClickHandler({ el, event, errorEl, member, site, siteUrl, clickHandler });
      }
      el.addEventListener('click', clickHandler);
    },
  );

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-edit-billing]'),
    function (
      el: HTMLElement & {
        dataset: { membersSuccess?: string | undefined; membersCancel?: string | undefined };
      },
    ) {
      const errorEl = el.querySelector<HTMLElement>('[data-members-error]');
      const membersSuccess = el.dataset.membersSuccess;
      const membersCancel = el.dataset.membersCancel;
      let successUrl: string | undefined;
      let cancelUrl: string | undefined;

      if (membersSuccess) {
        successUrl = new URL(membersSuccess, window.location.href).href;
      }

      if (membersCancel) {
        cancelUrl = new URL(membersCancel, window.location.href).href;
      }

      function clickHandler(event: Event) {
        el.removeEventListener('click', clickHandler);
        event.preventDefault();

        if (errorEl) {
          errorEl.innerText = '';
        }
        el.classList.add('loading');
        fetch(`${siteUrl}/members/api/session`, {
          credentials: 'same-origin',
        })
          .then(function (res) {
            if (!res.ok) {
              return null;
            }
            return res.text();
          })
          .then(function (identity) {
            return fetch(`${siteUrl}/members/api/create-stripe-update-session/`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                identity,
                successUrl,
                cancelUrl,
              }),
            }).then(function (res) {
              if (!res.ok) {
                throw new Error(t('Could not create Stripe checkout session'));
              }
              return res.json();
            });
          })
          .then(function (result: unknown) {
            const publicKey = readProperty(result, 'publicKey');
            const sessionId = readProperty(result, 'sessionId');
            if (typeof publicKey !== 'string' || typeof sessionId !== 'string') {
              throw new Error(t('Could not create Stripe checkout session'));
            }
            if (!window.Stripe) {
              throw new TypeError('window.Stripe is not a function');
            }
            const stripe = window.Stripe(publicKey);
            return stripe.redirectToCheckout({
              sessionId,
            });
          })
          .then(function (result) {
            if (result.error) {
              throw new Error(t(result.error.message));
            }
          })
          .catch(function (err) {
            console.error(err);
            el.addEventListener('click', clickHandler);
            el.classList.remove('loading');
            if (errorEl) {
              errorEl.innerText = err.message;
            }
            el.classList.add('error');
          });
      }
      el.addEventListener('click', clickHandler);
    },
  );

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-manage-billing]'),
    function (el: HTMLElement & { dataset: { membersReturn?: string | undefined } }) {
      const errorEl = el.querySelector<HTMLElement>('[data-members-error]');
      const membersReturn = el.dataset.membersReturn;
      let returnUrl: string | undefined;

      if (membersReturn) {
        returnUrl = new URL(membersReturn, window.location.href).href;
      }

      function clickHandler(event: Event) {
        el.removeEventListener('click', clickHandler);
        event.preventDefault();

        if (errorEl) {
          errorEl.innerText = '';
        }
        el.classList.add('loading');
        fetch(`${siteUrl}/members/api/session`, {
          credentials: 'same-origin',
        })
          .then(function (res) {
            if (!res.ok) {
              return null;
            }
            return res.text();
          })
          .then(function (identity) {
            return fetch(`${siteUrl}/members/api/create-stripe-billing-portal-session/`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                identity,
                returnUrl,
              }),
            }).then(function (res) {
              if (!res.ok) {
                throw new Error(t('Could not create Stripe billing portal session'));
              }
              return res.json();
            });
          })
          .then(function (result: unknown) {
            const url = readProperty(result, 'url');
            if (typeof url !== 'string') {
              throw new Error(t('Could not create Stripe billing portal session'));
            }
            return window.location.assign(url);
          })
          .catch(function (err) {
            console.error(err);
            el.addEventListener('click', clickHandler);
            el.classList.remove('loading');
            if (errorEl) {
              errorEl.innerText = err.message;
            }
            el.classList.add('error');
          });
      }
      el.addEventListener('click', clickHandler);
    },
  );

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-signout]'),
    function (el: HTMLElement) {
      function clickHandler(event: Event) {
        el.removeEventListener('click', clickHandler);
        event.preventDefault();
        el.classList.remove('error');
        el.classList.add('loading');
        fetch(`${siteUrl}/members/api/session`, {
          method: 'DELETE',
        }).then(function (res) {
          if (res.ok) {
            window.location.replace(siteUrl);
          } else {
            el.addEventListener('click', clickHandler);
            el.classList.remove('loading');
            el.classList.add('error');
          }
        });
      }
      el.addEventListener('click', clickHandler);
    },
  );

  const hasRetentionOffers = (offers || []).some((offer) => offer.redemption_type === 'retention');

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-cancel-subscription]'),
    function (el: HTMLElement & { dataset: { membersCancelSubscription: string } }) {
      const errorEl = el.parentElement?.querySelector<HTMLElement>('[data-members-error]');
      function clickHandler(event: Event) {
        event.preventDefault();

        const subscriptionId = el.dataset.membersCancelSubscription;

        // If retention offer is available, open Portal to show the offer
        if (hasRetentionOffers) {
          doAction?.('openPopup', {
            page: 'accountPlan',
            pageData: {
              subscriptionId,
              action: 'cancel',
            },
          });

          return;
        }

        el.removeEventListener('click', clickHandler);
        el.classList.remove('error');
        el.classList.add('loading');

        if (errorEl) {
          errorEl.innerText = '';
        }

        return fetch(`${siteUrl}/members/api/session`, {
          credentials: 'same-origin',
        })
          .then(function (res) {
            if (!res.ok) {
              return null;
            }

            return res.text();
          })
          .then(function (identity) {
            return fetch(`${siteUrl}/members/api/subscriptions/${subscriptionId}/`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                identity,
                smart_cancel: true,
              }),
            });
          })
          .then(function (res) {
            if (res.ok) {
              window.location.reload();
            } else {
              el.addEventListener('click', clickHandler);
              el.classList.remove('loading');
              el.classList.add('error');

              if (errorEl) {
                errorEl.innerText = t(
                  'There was an error cancelling your subscription, please try again.',
                );
              }
            }
          });
      }
      el.addEventListener('click', clickHandler);
    },
  );

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-continue-subscription]'),
    function (el: HTMLElement & { dataset: { membersContinueSubscription: string } }) {
      const errorEl = el.parentElement?.querySelector<HTMLElement>('[data-members-error]');
      function clickHandler(event: Event) {
        el.removeEventListener('click', clickHandler);
        event.preventDefault();
        el.classList.remove('error');
        el.classList.add('loading');

        const subscriptionId = el.dataset.membersContinueSubscription;

        if (errorEl) {
          errorEl.innerText = '';
        }

        return fetch(`${siteUrl}/members/api/session`, {
          credentials: 'same-origin',
        })
          .then(function (res) {
            if (!res.ok) {
              return null;
            }

            return res.text();
          })
          .then(function (identity) {
            return fetch(`${siteUrl}/members/api/subscriptions/${subscriptionId}/`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                identity,
                cancel_at_period_end: false,
              }),
            });
          })
          .then(function (res) {
            if (res.ok) {
              window.location.reload();
            } else {
              el.addEventListener('click', clickHandler);
              el.classList.remove('loading');
              el.classList.add('error');

              if (errorEl) {
                errorEl.innerText = t(
                  'There was an error continuing your subscription, please try again.',
                );
              }
            }
          });
      }
      el.addEventListener('click', clickHandler);
    },
  );
}
