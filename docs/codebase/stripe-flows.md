# Stripe Flows

## Stripe Connect

Ghost has a Stripe Connect integration. The client ID is part of the Ghost
codebase, allowing any Ghost instance served over HTTPS to start the OAuth flow.

1. The user selects **Connect with Stripe** in Ghost Admin and is redirected to
   Stripe.
2. Stripe redirects the user to `stripe.ghost.org` after authorization.
3. `stripe.ghost.org` exchanges the authorization code and returns a
   base64-encoded payload containing `s`, `p`, `a`, `l`, `n`, and `i`. The `a`
   value is Stripe's OAuth `access_token`, not the account's secret key.
4. Ghost validates the state in `s`, then maps and stores the connection
   settings.

This flow is implemented in
[`services/members/stripe-connect.js`](../../ghost/core/server/services/members/stripe-connect.js).

## Stripe subscription checkout

1. Ghost receives a request to create a checkout session for a tier and billing
   cadence.
2. Ghost checks that the tier is not archived.
3. Ghost records what the buyer gave as a pending checkout: their name, the
   newsletters they chose, the offer, how they can sign in once they've paid,
   and where they came from.
4. Ghost looks for the Stripe Price associated with the tier and cadence.
5. Ghost checks the price against Stripe.
6. If needed, Ghost creates the Stripe Product and Price and stores them
   locally.
7. Ghost creates a Stripe Checkout Session with that price. The session's
   metadata names the pending checkout by `ghost_checkout_id`, and the
   subscription's metadata holds where the buyer came from.

When the buyer has paid, the `checkout.session.completed` webhook reads the
pending checkout back by that id and makes the buyer a paid member with what
they gave. Stripe's metadata takes at most 50 keys of 500 characters, and
anyone with access to the Stripe account can read it, so Ghost keeps these
details itself. A session opened before Ghost kept pending checkouts carries
the details in its own metadata, and the webhook reads them from there. If
Ghost can't read the pending checkout back, the buyer still becomes a paid
member, on the site's default newsletters.

Ghost deletes each pending checkout no sooner than 31 days after the checkout
started: a session stays open for at most a day, and Stripe can send its
events for 30 days after that. A daily job deletes the expired ones. The
Stripe domain keeps pending checkouts in a repository, in
[`services/stripe/pending-checkouts`](../../ghost/core/server/services/stripe/pending-checkouts/).

## Changing plan

A paid member changes plan from Portal, which asks the members API to update
their subscription (`PUT /members/api/subscriptions/:id/`).

1. Ghost changes the subscription's price in Stripe, which invoices and charges
   the member for the change straight away. Ghost then removes any discount
   and ends any trial.
2. Ghost reads the subscription's latest invoice and its payment back from
   Stripe, and links the subscription to the member as it now is.
3. When the payment is made, or fails, Ghost responds `204`.
4. When the member's bank wants them to authenticate the payment (Strong
   Customer Authentication, such as 3D Secure), the payment's status is
   `requires_action`, and Ghost responds `200` with the payment's
   `clientSecret` and the site's Stripe `publicKey`.
5. Portal confirms the payment with Stripe.js (`confirmCardPayment`), which
   opens the bank's dialog over the page.

The price has changed by step 4, and the subscription is `past_due` until the
payment is made, so a member who doesn't authenticate is told that their plan
changed and is still to be paid for. The `customer.subscription.updated`
webhook brings the subscription's status up to date once they do.

Portal and Ghost are released separately. A Portal that doesn't know about the
`200` response treats it as the `204` it used to get, and a Ghost that doesn't
send it never asks Portal to authenticate.

The flow is implemented by `MemberRepository.updateSubscription`,
`StripeAPI.getPaymentToAuthenticate` and Portal's `updateSubscription` action.

## Creating a tier

1. Ghost receives a request to create a tier with monthly and yearly prices.
2. Ghost creates the corresponding Stripe Product and Prices.
3. Ghost stores their details in the database.

The checkout and tier price flows are implemented by
[`payments-service.js`](../../ghost/core/server/services/members/members-api/services/payments-service.js).

For manual and automated development workflows, see
[Testing Stripe locally](../contributing/testing-stripe.md).
