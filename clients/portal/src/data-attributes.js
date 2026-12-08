/* eslint-disable no-console */
import { getCheckoutSessionDataFromPlanAttribute, getUrlHistory } from './utils/helpers';
import { HumanReadableError, chooseBestErrorMessage } from './utils/errors';
import { t } from './utils/i18n';
import { fetchWithEdgeChallenge } from './utils/edge-challenge';
import { journey } from './telemetry';
import { refusalIn } from './telemetry/failures';

function displayErrorIfElementExists(errorEl, message) {
  if (errorEl) {
    errorEl.innerText = message;
  }
}

function handleError(error, form, errorEl) {
  form.classList.add('error');
  const defaultMessage = t('There was an error sending the email, please try again');
  displayErrorIfElementExists(errorEl, chooseBestErrorMessage(error, defaultMessage));
}

/** @param {{
 *   event: {
 *     preventDefault(): void,
 *     target: {
 *       querySelector(selector: string): Element | { value: string } | null | undefined,
 *       querySelectorAll(selector: string): ArrayLike<Element | { value: string }> | undefined
 *     }
 *   },
 *   form: Pick<HTMLFormElement, 'addEventListener' | 'removeEventListener' | 'dataset'> & {
 *     classList: Pick<DOMTokenList, 'add' | 'remove'>
 *   },
 *   errorEl?: { innerText: string } | null,
 *   siteUrl: string,
 *   submitHandler: EventListener,
 *   doAction?: (action: string, data: { email: string, otcRef: string, inboxLinks?: object }) => unknown,
 *   captureException?: (error: unknown) => unknown,
 * }} props */
export async function formSubmitHandler({
  event,
  form,
  errorEl,
  siteUrl,
  submitHandler,
  doAction,
  captureException,
}) {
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
  let emailType = undefined;
  const labels = [];
  const newsletters = [];

  const labelInputs = event.target.querySelectorAll('input[data-members-label]') || [];
  for (let i = 0; i < labelInputs.length; ++i) {
    labels.push(labelInputs[i].value);
  }

  const newsletterInputs =
    event.target.querySelectorAll(
      'input[type=hidden][data-members-newsletter], input[type=checkbox][data-members-newsletter]:checked, input[type=radio][data-members-newsletter]:checked',
    ) || [];
  for (let i = 0; i < newsletterInputs.length; ++i) {
    newsletters.push({ name: newsletterInputs[i].value });
  }

  if (form.dataset.membersForm) {
    emailType = form.dataset.membersForm;
  }

  const wantsOTC = emailType === 'signin' && form?.dataset?.membersOtc === 'true';
  const journeyName = emailType === 'signin' ? 'sign_in' : 'sign_up_free';

  journey.submit(journeyName, 'theme_form');
  form.classList.add('loading');
  const urlHistory = getUrlHistory();
  const reqBody = {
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
      headers: { 'Content-Type': 'application/json', ...journey.traceHeaders(siteUrl) },
      body: JSON.stringify({ ...reqBody, integrityToken }),
    });

    if (magicLinkRes.ok) {
      journey.handOff(journeyName, 'email');
      form.classList.add('success');

      let responseBody;
      if (wantsOTC) {
        try {
          responseBody = await magicLinkRes.clone().json();
        } catch (e) {
          responseBody = undefined;
        }
      }

      const otcRef = responseBody?.otc_ref;
      if (otcRef && typeof doAction === 'function') {
        try {
          doAction('startSigninOTCFromCustomForm', {
            email: (email || '').trim(),
            otcRef,
            inboxLinks: responseBody?.inboxLinks,
          });
        } catch (e) {
          console.error(e);
          captureException?.(e);
        }
      }
    } else {
      const e = await HumanReadableError.fromApiResponse(magicLinkRes);
      journey.fail(journeyName, e);
      const errorMessage = chooseBestErrorMessage(e, t('Failed to send magic link email'));
      displayErrorIfElementExists(errorEl, errorMessage);
      form.classList.add('error'); // Ensure error state is set here
    }
  } catch (err) {
    journey.fail(journeyName, err);
    handleError(err, form, errorEl);
  } finally {
    // Always let the visitor submit again, including after a network error or a blocked or
    // failed bot challenge
    form.addEventListener('submit', submitHandler);
    form.classList.remove('loading');
  }
}

export function planClickHandler({ event, el, errorEl, siteUrl, site, member, clickHandler }) {
  el.removeEventListener('click', clickHandler);
  event.preventDefault();
  const plan = el.dataset.membersPlan;
  const requestData = getCheckoutSessionDataFromPlanAttribute(site, plan.toLowerCase());
  const successUrl = el.dataset.membersSuccess;
  const cancelUrl = el.dataset.membersCancel;
  let checkoutSuccessUrl;
  let checkoutCancelUrl;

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
  const metadata = member
    ? {
        checkoutType: 'upgrade',
      }
    : {};
  const urlHistory = getUrlHistory();

  if (urlHistory) {
    metadata.urlHistory = urlHistory;
  }
  const journeyName = member ? 'upgrade' : 'sign_up_paid';
  journey.submit(journeyName, 'theme_button');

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
          ...journey.traceHeaders(siteUrl),
        },
        body: JSON.stringify({
          ...requestData,
          identity,
          successUrl: checkoutSuccessUrl,
          cancelUrl: checkoutCancelUrl,
          metadata,
        }),
      }).then(async function (res) {
        if (!res.ok) {
          journey.fail(journeyName, await refusalIn(res));
          throw new Error(t('Could not create Stripe checkout session'));
        }
        return res.json();
      });
    })
    .then(function (responseBody) {
      journey.handOff(journeyName, 'stripe');
      if (responseBody.url) {
        return window.location.assign(responseBody.url);
      }
      const stripe = window.Stripe(responseBody.publicKey);
      return stripe
        .redirectToCheckout({
          sessionId: responseBody.sessionId,
        })
        .then(function (redirectResult) {
          if (redirectResult.error) {
            throw new Error(redirectResult.error.message);
          }
        });
    })
    .catch(function (err) {
      journey.fail(journeyName, err);
      console.error(err);
      el.addEventListener('click', clickHandler);
      el.classList.remove('loading');
      if (errorEl) {
        errorEl.innerText = err.message;
      }
      el.classList.add('error');
    });
}

/** @param {{
 *   siteUrl?: string,
 *   site?: object,
 *   member?: object | null,
 *   offers?: object[],
 *   doAction?: Function,
 *   captureException?: Function
 * }} options */
export function handleDataAttributes({
  siteUrl,
  site = {},
  member,
  offers = [],
  doAction,
  captureException,
} = {}) {
  if (!siteUrl) {
    return;
  }

  siteUrl = siteUrl.replace(/\/$/, '');
  Array.prototype.forEach.call(
    document.querySelectorAll('form[data-members-form]'),
    function (form) {
      const errorEl = form.querySelector('[data-members-error]');
      function submitHandler(event) {
        formSubmitHandler({
          event,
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

  Array.prototype.forEach.call(document.querySelectorAll('[data-members-plan]'), function (el) {
    const errorEl = el.querySelector('[data-members-error]');
    function clickHandler(event) {
      planClickHandler({ el, event, errorEl, member, site, siteUrl, clickHandler });
    }
    el.addEventListener('click', clickHandler);
  });

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-edit-billing]'),
    function (el) {
      const errorEl = el.querySelector('[data-members-error]');
      const membersSuccess = el.dataset.membersSuccess;
      const membersCancel = el.dataset.membersCancel;
      let successUrl;
      let cancelUrl;

      if (membersSuccess) {
        successUrl = new URL(membersSuccess, window.location.href).href;
      }

      if (membersCancel) {
        cancelUrl = new URL(membersCancel, window.location.href).href;
      }

      function clickHandler(event) {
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
          .then(function (result) {
            const stripe = window.Stripe(result.publicKey);
            return stripe.redirectToCheckout({
              sessionId: result.sessionId,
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
    function (el) {
      const errorEl = el.querySelector('[data-members-error]');
      const membersReturn = el.dataset.membersReturn;
      let returnUrl;

      if (membersReturn) {
        returnUrl = new URL(membersReturn, window.location.href).href;
      }

      function clickHandler(event) {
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
          .then(function (result) {
            return window.location.assign(result.url);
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

  Array.prototype.forEach.call(document.querySelectorAll('[data-members-signout]'), function (el) {
    function clickHandler(event) {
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
  });

  const hasRetentionOffers = (offers || []).some((offer) => offer.redemption_type === 'retention');

  Array.prototype.forEach.call(
    document.querySelectorAll('[data-members-cancel-subscription]'),
    function (el) {
      const errorEl = el.parentElement.querySelector('[data-members-error]');
      function clickHandler(event) {
        event.preventDefault();

        const subscriptionId = el.dataset.membersCancelSubscription;

        // If retention offer is available, open Portal to show the offer
        if (hasRetentionOffers) {
          doAction('openPopup', {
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
    function (el) {
      const errorEl = el.parentElement.querySelector('[data-members-error]');
      function clickHandler(event) {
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
