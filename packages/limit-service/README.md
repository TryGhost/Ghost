# Limit Service
This module is intended to hold **all of the logic** for testing if site:
- would be over a given limit if they took an action (i.e. added one more thing, switched to a different limit)
- if they are over a limit already
- consistent error messages explaining why the limit has been reached

## Install

`npm install @tryghost/limit-service --save`

or

`yarn add @tryghost/limit-service`


## Usage
Below is a sample code to wire up limit service and perform few common limit checks:

```js
import knex from 'knex';
import errors from '@tryghost/errors';
import { LimitService } from '@tryghost/limit-service';

// create a LimitService instance
const limitService = new LimitService();

// setup limit configuration
// currently supported limit keys are: staff, members, customThemes, customIntegrations, uploads,
// limitStripeConnect, limitAnalytics, and limitSocialWeb
// all limit configs support custom "error" configuration that is a template string
const limits = {
    // staff and member are "max" type of limits accepting "max" configuration
    staff: {
        max: 1,
        error: 'Your plan supports up to {{max}} staff users. Please upgrade to add more.'
    },
    members: {
        max: 1000,
        error: 'Your plan supports up to {{max}} members. Please upgrade to reenable publishing.'
    },
    // customThemes is an allowlist type of limit accepting the "allowlist" configuration
    customThemes: {
        allowlist: ['casper', 'dawn', 'lyra'],
        error: 'All our official built-in themes are available the Starter plan, if you upgrade to one of our higher tiers you will also be able to edit and upload custom themes for your site.'
    },
    // customIntegrations is a "flag" type of limits accepting disabled boolean configuration
    customIntegrations: {
        disabled: true,
        error: 'You can use all our official, built-in integrations on the Starter plan. If you upgrade to one of our higher tiers, you’ll also be able to create and edit custom integrations and API keys for advanced workflows.'
    },
    // emails is a hybrid type of limit that can be a "flag" or a "max periodic" type
    // below is a "flag" type configuration
    emails: {
        disabled: true,
        error: 'Email sending has been temporarily disabled whilst your account is under review.'
    },
    // following is a "max periodic" type of configuration
    // note if you use this configuration, the limit service has to also get a
    // "subscription" parameter to work as expected
    // emails: {
    //     maxPeriodic: 42,
    //     error: 'Your plan supports up to {{max}} emails. Please upgrade to reenable sending emails.'
    // }
    uploads: {
        // max key is in bytes
        max: 5000000,
        // formatting of the {{ max }} variable is in MB, e.g: 5MB
        error: 'Your plan supports uploads of max size up to {{max}}. Please upgrade to reenable uploading.'
    },
    limitStripeConnect: {},
    limitAnalytics: {
        disabled: false
    },
    limitSocialWeb: {
        disabled: true
    }
};

// This information is needed for the limit service to work with "max periodic" limits
// The interval value has to be 'month' as that's the only interval that was needed for
// current use case
// The startDate has to be in ISO 8601 format (https://en.wikipedia.org/wiki/ISO_8601)
const subscription = {
    interval: 'month',
    startDate: '2023-09-18T19:00:52Z'
};

// initialize the URL linking to help documentation etc.
const helpLink = 'https://ghost.org/help/';

// initialize knex db connection for the limit service to use when running query checks
const db = {
    knex: knex({
        client: 'mysql',
        connection: {
            user: 'root',
            password: 'toor',
            host: 'localhost',
            database: 'ghost',
        }
    });
};

// finish initializing the limits service
limitService.loadLimits({limits, subscription, db, helpLink, errors});

// perform limit checks

// check if there is a 'staff' limit configured
if (limitService.isLimited('staff')) {
    // throws an error if current 'staff' limit **would** go over the limit set up in configuration (max:1)
    await limitService.errorIfWouldGoOverLimit('staff');

    // same as above but overrides the default max check from max of 1 to 100
    // useful in cases you need to check if specific instance would still be over the limit if the limit changed
    await limitService.errorIfWouldGoOverLimit('staff', {max: 100});
}

// "max" types of limits have currentCountQuery method requiring a number that is currently in use for the limit
// for example it could be 1, 3, 5 or whatever amount of 'staff' is currently in the system
const staffCount = await limitService.currentCountQuery('staff');

// do something with that number
console.log(`Your current staff count is at: ${staffCount}!`);

// check if there is a 'members' limit configured
if (limitService.isLimited('members')) {
    // throws an error if current 'staff' limit **is** over the limit set up in configuration (max: 1000)
    await limitService.errorIfIsOverLimit('members');

    // same as above but overrides the default max check from max of 1000 to 10000
    // useful in cases you need to check if specific instance would still be over the limit if the limit changed
    await limitService.errorIfIsOverLimit('members', {max: 10000});
}

if (limitService.isLimited('uploads')) {
    // for the uploads limit we HAVE TO pass in the "currentCount" parameter and use bytes as a base unit
    await limitService.errorIfIsOverLimit('uploads', {currentCount: frame.file.size});
}

// Limits expose an async `checkWouldGoOverLimit` method, which can be used to check whether a limit has been reached, but not throw an error:
if (await limitService.checkWouldGoOverLimit('members')) {
    console.log('Members limit has been reached!');
}

// Flag limits additionally expose a `isDisabled` sync check, which can be used instead of the async `checkWouldGoOverLimit`:
if (limitService.isDisabled('limitSocialWeb')) {
    console.log('Social web is disabled by config!'));
}

// check if any of the limits are acceding
if (limitService.checkIfAnyOverLimit()) {
    console.log('One of the limits has acceded!');
}
```

### Transactions

Some limit types (`max` or `maxPeriodic`) need to fetch the current count from the database. Sometimes you need those checks to also run in a transaction. To fix that, you can pass the `transacting` option to all the available checks.

```js
db.transaction((transacting) => {
    const options = {transacting};

    await limitService.errorIfWouldGoOverLimit('newsletters', options);
    await limitService.errorIfIsOverLimit('newsletters', options);
    const a = await limitService.checkIsOverLimit('newsletters', options);
    const b = await limitService.checkWouldGoOverLimit('newsletters', options);
    const c = await limitService.checkIfAnyOverLimit(options);
});
```

### Types of limits
At the moment there are four different types of limits that limit service allows to define. These types are:
1. `flag` - is an "on/off" switch for certain feature. Example use case: "disable all emails". It's identified by a `disabled: true` property in the "limits" configuration.
2. `max` - checks if the maximum amount of the resource has been used up.Example use case: "disable creating a staff user when maximum of 5 has been reached". To configure this limit add `max: NUMBER` to the configuration. The limits that support max checks are listed under "Supported limits" below.
3. `maxPeriodic` - it's a variation of `max` type with a difference that the check is done over certain period of time. Example use case: "disable sending emails when the sent emails count has acceded a limit for last billing period". To enable this limit define `maxPeriodic: NUMBER` in the limit configuration and provide a subscription configuration when initializing the limit service instance. The subscription object comes as a separate parameter and has to contain two properties: `startDate` and `interval`, where `startDate` is a date in  ISO 8601 format and period is `'month'` (other values like `'year'` are not supported yet)
4. `allowList` - checks if provided value is defined in configured "allowlist". Example use case: "disable theme activation if it is not an official theme". To configure this limit define ` allowlist: ['VALUE_1', 'VALUE_2', 'VALUE_N']` property in the "limits" parameter.

### Supported limits
The limits the service supports are the keys of the "config" module: `members`, `limitAutomations`, `newsletters`, `emails`, `staff`, `allStaff`, `inviteEmails`, `customIntegrations`, `customThemes`, `uploads`, `limitStripeConnect`, `limitAnalytics`, `limitSocialWeb`, `limitCustomFields` and `publicSiteAccess`.

Any of them can be a `flag`. Only `customThemes` can be an `allowList`. Only the limits that count something can have a `max` or `maxPeriodic`: `members`, `limitAutomations`, `newsletters`, `staff`, `allStaff` and `inviteEmails` take either, `emails` takes only `maxPeriodic`, and `uploads`, which compares a file's size, takes only `max`. `hostLimitsSchema`, below, states the same rules.

### Host configuration
`hostLimitsSchema` declares the limits configuration the service accepts, and `HostLimits` is
its type: absent or `null` for no limits, or for each supported name, which kinds it may be,
a `max` or `maxPeriodic` that is an integer from 0 to 2⁵³ or its digits as text (a larger count is refused), a `disabled` that is a
boolean, `'true'`, `'false'` or `null`, a non-empty `allowlist` of non-empty strings, and an
`error` that is text or `null`. A field set to `undefined` is one left out. Names the service
does not know, and fields it does not read, such as `currentCountQuery` or `formatter`, are
ignored; a known name spelled another way, such as `Staff`, is refused. A periodic limit also
needs a subscription whose start is ISO 8601.

`parseHostLimits(hostLimits, {subscription})` reads configuration data of any shape, such as
Ghost's `hostSettings:limits` and `hostSettings:subscription`, into the `limits` and
`subscription` that `loadLimits` takes. It reads each limit on its own and never throws. A
valid limit is loaded in its accepted form: digits become a number, `'true'` and `'false'`
become booleans, and an `error` that is not text is dropped for the default message. An
invalid limit is left out, so its feature is unlimited, and every other limit still loads.
It returns `problems`: one for each entry it refuses, with `limitLoaded: false` and only the
first reason, and on an entry that loads, one for each count written as digits, each flag's
`disabled` written as `'true'` or `'false'`, and each `error` that is neither text nor `null`.
Everything else on a loaded entry is accepted without a problem: a `disabled` next to a
`max`, `maxPeriodic` or `allowlist`, an `error` of `null`, and fields the service does not
read, such as `currentCountQuery` or `formatter`. `limitLoaded` describes the entry as the
host wrote it, not the feature: a `Staff` entry is refused while an exact `staff` entry
beside it still applies. Each problem has a `code`;
depending on the code it also names the `limit`, the `field` (or the conflicting `fields`)
and a `value` description that quotes only numbers, booleans and short text. Ghost logs each
problem with the message `HOST_LIMIT_CONFIG_WARNING`. Admin's `useLimiter` logs every problem
when its caller names no limits, and otherwise the problems with the limits its caller asked
for and those that name no limit. It does nothing for a top-level `limits` that is `false`,
`0` or `''`, so it logs no `limits-not-object` for those, where Ghost does. Admin's upload check parses only the `uploads` limit,
without logging, and leaves to the server a limit whose `currentCountQuery` is empty, which
servers before these rules do not load.

### Frontend usage
In case the limit check is run without direct access to the database you can override `currentCountQuery` functions for each "max" or "maxPeriodic" type of limit. An example use case would be a frontend client running in a browser. A browser client can check the limit data through HTTP request and then provide that data to the limit service. Example code to do exactly that:

```js
const limitService = new LimitService();

let limits = {
    staff: {
        max: 2,
        currentCountQuery: async () => (await fetch('/api/staff')).json().length
    }
};

limitService.loadLimits({limits, errors});

if (await limitService.checkIsOverLimit('staff')) {
    // do something as "staff" limit has been reached
};
```

### Custom error messages
Errors returned by the limit service can be customized. When configuring the limit service through `loadLimits` method `limits` objects can specify an `error` property that is a template string. Additionally, "MaxLimit" limit type supports following variables- {{count}} and {{max}}.

An example configuration for "MaxLimit" limit using an error template can look like following:
```json
"staff": {
    "max": 5,
    "error": "Your plan supports up to {{max}} staff users and you currently have {{count}}. Please upgrade to add more."
}
```

## Develop

This is a mono repository, managed with [lerna](https://lernajs.io/).

Follow the instructions for the top-level repo.
1. `git clone` this repo & `cd` into it as usual
2. Run `yarn` to install top-level dependencies.


## Run

- `yarn dev`


## Test

- `yarn lint` run just eslint
- `yarn test` run lint and tests




# Copyright & License

Copyright (c) 2013-2026 Ghost Foundation - Released under the [MIT license](LICENSE).
