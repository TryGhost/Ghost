# Stripe Service

This package contains code for Ghost's Stripe integration. It interacts with Stripe's API and handles webhooks.

The main export of this package is the `StripeService` class. It includes a wrapper around the Stripe API and webhook handling logic. It is instantiated in Ghost's `core/server/services/stripe` service.

## Stripe API

The `StripeAPI` class is a wrapper around the Stripe API. It is used by the `StripeService` class to interact with Stripe's API.

## Stripe Webhooks

Ghost listens for Stripe webhooks to know when a customer has subscribed to a plan, when a subscription has been cancelled, when a payment has failed, etc.

Things to keep in mind when working with Stripe webhooks:

- Webhooks can arrive out of order. `checkout.session.completed` webhooks may arrive before or after `customer.subscription.created` webhooks.
- Webhooks can be received and processed in parallel, so you should not rely on the order of the webhooks to determine the order of operations.
- Operations in Stripe almost always produce multiple events, increasing the likelihood of race conditions.

See Stripe's [Webhooks Guide](https://docs.stripe.com/webhooks) for more information.

### Webhook Manager

This class is responsible for registering the webhook endpoints with Stripe, so Stripe knows where to send the webhooks.

More than one Ghost can serve a site, each with its own memory. Creating or replacing the endpoint runs under a lock on the two settings that store its id and secret, so only one Ghost creates it and the others use the one it saved. A Ghost whose secret fails to verify an event reads the stored secret again, in case another Ghost has replaced the endpoint since.

### Webhook Controller

This class is responsible for handling the webhook events. It accepts the webhook event payload and delegates it to the appropriate handler based on the event type.

Each handler returns what it did with the event: handled, ignored, or refused with a reason the publisher's setup caused, such as a subscription with more than one price. A refusal also says whether Stripe should send the event again, and the controller responds with 200 unless it should, as Stripe retries every other status for three days. A refusal that can resolve itself, such as a subscription's first invoice arriving before the checkout that makes the buyer a member, keeps an error status so Stripe retries it. Only an error Ghost didn't expect fails the event and goes to Sentry.

### Events

The Webhook Controller listens for the following events:

- `customer.subscription.deleted`
- `customer.subscription.updated`
- `customer.subscription.created`
- `invoice.payment_succeeded`
- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `charge.refunded`

Ghost changes nothing when a Checkout session expires. It counts the expired checkouts this site created as `stripe_checkout.expire`, so checkouts started can be set against those completed and those abandoned. Stripe expires a session 24 hours after it was created, so the count arrives a day after the checkout started.

### Pending checkouts

A paid signup's Checkout session doesn't carry what the buyer gave when they started it, such as their name and the newsletters they chose. Ghost records those as a pending checkout before it creates the session, and the session's metadata names the record by `ghost_checkout_id`. The `checkout.session.completed` handler reads the record back. The Stripe service owns the `PendingCheckoutRepository` (`pending-checkouts/`), which the members API is given to record checkouts, and runs its daily clean-up job (`jobs/`). See [Stripe subscription checkout](../../../../../docs/codebase/stripe-flows.md#stripe-subscription-checkout).

## Stripe Flows

### Checkout Session Flow: New Subscription

```mermaid
sequenceDiagram
    actor Member as Member
    participant Portal
    participant Ghost
    participant Stripe

    Member->>Portal: Signs up for a paid plan
    Portal->>Ghost: Create checkout session
    Ghost->>Ghost: Record pending checkout
    Ghost->>Stripe: Create checkout session, naming the pending checkout
    Stripe-->>Ghost: Return session ID
    Ghost-->>Portal: Return session ID
    Portal->>Stripe: Redirect to checkout page
    Note over Portal: Member enters payment details in Stripe's secure portal
    Stripe-->>Portal: Redirect to success URL

    par Webhook Events
        Stripe->>Ghost: customer.subscription.created
        Ghost->>Ghost: Upsert member and subscription
        Stripe->>Ghost: checkout.session.completed
        Ghost->>Ghost: Read pending checkout, upsert member and subscription
        Stripe->>Ghost: customer.subscription.updated
        Ghost->>Ghost: Upsert member and subscription
        Stripe->>Ghost: invoice.payment_succeeded
        Ghost->>Ghost: Record payment
    end
```
