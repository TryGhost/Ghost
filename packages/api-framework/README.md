# API Framework

API framework used by Ghost

## Purpose

Composable framework for Ghost API controllers, request framing, validation/serialization pipelines, and HTTP response helpers.

## Usage

### Stages

Each request goes through the following stages:

- input validation
- filter
- input serialisation
- permissions
- query
- output serialisation

The framework we are building pipes a request through these stages in respect of the API controller configuration.

### Frame

Is a class, which holds all the information for request processing. We pass this instance by reference.
Each function can modify the original instance. No need to return the class instance.

Existing TypeScript controllers can describe the data and options their
configuration and validation stages are expected to provide:

```ts
import type { Controller, Frame } from '@tryghost/api-framework';

type ReadFrame = Frame<{ data: { id: string } }>;

const controller = {
  read: {
    data: ['id'],
    query(frame: ReadFrame) {
      return models.Post.findOne({ id: frame.data.id });
    },
  },
} satisfies Controller<{ read: ReadFrame }>;
```

Use `satisfies` so the framework checks the controller configuration without
widening its inferred methods. Frames without a custom shape expose `id` as
`string | undefined` on both `data` and `options`.

These generics describe an endpoint's expected working shape; they do not
validate raw HTTP input. Use them as the compatibility bridge for existing
endpoints. The schema-aware definition API below derives parsed request types
from Zod when migrating an endpoint.

#### Structure

```
{
  original: Object,
  options: Object,
  data: Object,
  user: Object,
  file: Object,
  files: Array
}
```

#### Example

```
{
  original: {
    include: 'tags'
  },
  options: {
    withRelated: ['tags']
  },
  data: {
    posts: []
  }
}
```

### API Controller

A controller is no longer just a function, it's a set of configurations.

#### Structure

```
edit: function || object
```

```
edit: {
  headers: object,
  options: Array,
  data: Array,
  filterTransforms: function | Array,
  validation: object | function,
  permissions: boolean | object | function,
  query: function
}
```

`filterTransforms` is one transform, or a list of them applied in order, that shapes the method's
`filter` option before the query runs. The framework does not know what a transform is: the filter
stage passes the method's transforms, or an empty list, to the `prepareFilter` function in the API
utilities with the frame and the filter texts. A method with transforms fails with an
`IncorrectUsageError` when the utilities have no `prepareFilter` function.

Before any stage runs and before the cache key is built, the framework checks the shared options
against one Zod schema in `src/shared-options.ts`. Each option is read as text: a number, a
boolean or a string becomes its text, and a list becomes its items joined with commas, as lodash's
`toString` does. `null` and `undefined` are refused like an empty value, except by `filter` and
`name`, which accept them as they are. A value with no text form, such as the object
`?page[toString]=x` produces, is refused.

- `filter`, `page` and `limit` are checked for every method. `filter` is any text or a list of
  texts; `page` is digits; `limit` is digits or `all`.
- `id`, `columns`, `order`, `uuid`, `slug`, `name` and `email` are checked only for a method that
  leaves validation to the framework, one with no `schema` and no `validation` function. For its
  `browse`, `read` and `publish` methods they apply to its data as well.

A value that fails is refused with a `ValidationError` (HTTP 422) whose property names the channel
and the option, such as `options.page` or `data.slug`. A value that passes is written back as the
schema's output, so the method reads `page` and `limit` as numbers (`limit` may also be `all`, and
a number above `Number.MAX_SAFE_INTEGER` becomes that number), `columns` and `order` as text or a
list of texts, and the other options as text. A `null` or `undefined` `filter` or `name` stays as
it arrived.

The filter stage reads the `filter` option the same way when it runs, after validation, and hands
`prepareFilter` its texts as a non-empty list (`FilterTexts`), or `null` when the option is
absent, empty text or an empty list. The stage runs either way, so transforms can add conditions
when there is no filter.

#### Examples

```
edit: {
  headers: {
    cacheInvalidate: true
  },
  // Allowed url/query params
  options: ['include']
  // Url/query param validation configuration
  validation: {
    options: {
      include: {
        required: true,
        values: ['tags']
      }
    }
  },
  permissions: true,
  // Returns a model response!
  query(frame) {
    return models.Post.edit(frame.data, frame.options);
  }
}
```

```
read: {
  // Allowed url/query params, which will be remembered inside `frame.data`
  // This is helpful for READ requests e.g. `model.findOne(frame.data, frame.options)`.
  // Our model layer requires sending the where clauses as first parameter.
  data: ['slug']
  validation: {
    data: {
      slug: {
        values: ['eins']
      }
    }
  },
  permissions: true,
  query(frame) {
    return models.Post.findOne(frame.data, frame.options);
  }
}
```

```
edit: {
  validation() {
    // custom validation, skip framework
  },
  permissions: {
    unsafeAttrs: ['author']
  },
  query(frame) {
    return models.Post.edit(frame.data, frame.options);
  }
}
```

### Schema-aware methods

`defineMethod()` infers callback request types from Zod schemas. Register these
methods with `pipeline()` to parse request input into `frame.validated` before
schema-aware callbacks run. Both the HTTP wrapper and internal API calls use
the same parsing path.

```ts
import { defineMethod, pipeline, type Controller, type InferMethodFrame } from '@tryghost/api-framework';
import { z } from 'zod';

const read = defineMethod({
  schema: {
    options: z.object({
      id: z.string(),
      page: z.string().transform(Number).default(1),
    }),
  },
  permissions: true,
  query(frame) {
    // Inferred schema outputs: id is string and page is number.
    return { id: frame.validated.options.id, page: frame.validated.options.page };
  },
});

type ReadFrame = InferMethodFrame<typeof read>;
```

Schema-aware definitions reuse `ControllerMethod<ReadFrame>` for their callback
types. They can also be checked with the shared generic controller contract:

```ts
const controller = {
  docName: 'widgets',
  read,
} satisfies Controller<{ read: ReadFrame }>;

const api = pipeline(controller, apiUtils);
await api.read({ id: 'widget-id', page: '2' });
```

Declare `schema.options`, `schema.body`, or both. Only declared channels appear
in `frame.validated`. Callbacks for `validation`, `permissions`,
`permissions.before`, `query`, and `generateCacheKeyData` receive the same inferred
frame. `permissions` and `query` are required in schema-aware definitions.

The validated channels use `z.output`, including defaults and transforms, rather
than the schema's input type. Schema-method callbacks expose `frame.data` as
`never`; use `frame.validated.body` for request data. This applies to validation,
permission hooks, permissions, cache-key callbacks, queries, and extracted
helpers. Serializers retain the normal `Frame` type and its mutable working
`data`. Working `frame.options` remains dictionary-shaped, including an untrusted
`id`, rather than the default frame's `string | undefined` convenience type.
`frame.validated` and its channel properties are readonly references;
the schemas determine whether their nested output values are readonly. The
pipeline passes input directly to Zod without an additional deep clone. Zod
constructs new objects and arrays for explicitly described structures, but
`z.unknown()`, `z.any()`, passthrough values, and custom transforms can retain
input references. Treat input as read-only in refinements and transforms, and
describe nested structures explicitly when parsed values must be isolated from
working-frame mutations.

For schema methods, the body copy used by `frame.data` is deferred until a
serializer or legacy helper first reads it. Methods that use only `frame.validated`
avoid that copy entirely. Reading `frame.data` creates one mutable copy and
reuses it; assigning a replacement skips the copy. Legacy methods retain eager
body copying. A caller-supplied Frame that was already configured retains its
existing working data.

`schema.options` parses the original request's query, route params, and internal
options merged in that order, so route params override query values and internal
options override both. The `context` key is excluded; trusted context remains
on `frame.options.context`. Schemas do not require a matching `options` allowlist.
Keep the existing `options` and `data` configuration when serializers or legacy
helpers need those values in the mutable working frame.

`schema.body` parses the original request body, rather than `frame.data` (which
can contain params instead). A missing body is `undefined`, and an empty body
is `{}`; use Zod defaults or optional schemas when either is acceptable.

For schema methods, Zod replaces the legacy shared and API input validators.
It validates only the declared channels; declare both when both need validation.
An optional custom `validation` callback runs after parsing, before cache-key
generation and lookup, including on cache hits. Invalid input rejects with a
Ghost `ValidationError` (HTTP 422), whose property and issue paths identify the
`options` or `body` channel. Unexpected errors thrown by refinements or transforms
propagate unchanged.

The default cache key includes the working options (including trusted context)
and all parsed channels. `generateCacheKeyData` can use `frame.validated` to
provide a custom key. Input serializers and permissions run before cache lookup
on every request. Queries and output serializers run on cache misses.

Schema cache keys are generated only when `cache` is configured. The default
key keeps working options and validated channels in separate fields. Keys must
be JSON-compatible; for non-JSON schema outputs such as `Map`, `Set`, or
`bigint`, provide `generateCacheKeyData` that converts them to a suitable key.
Legacy key callbacks still run without a cache because some also prepare access
context, but their unused results are not serialized.

#### Resource bodies

Admin API writes send one resource in an array under a root key, such as
`{labels: [{name: 'News'}]}`. `resourceBody()` builds the schema for that body
and parses it to the resource, so callbacks do not unwrap it themselves:

```ts
import { defineMethod, resourceBody } from '@tryghost/api-framework';
import { z } from 'zod';

const label = z.object({ name: z.string() });

const add = defineMethod({
  schema: { body: resourceBody('labels', label) },
  permissions: true,
  query(frame) {
    // The label itself, not {labels: [label]}.
    return frame.validated.body.name;
  },
});
```

The body must hold exactly one resource. Validation issues keep their path in
the body as sent, such as `body.labels.0.name`, and `z.input` of the schema is
still that body. `frame.data` is unchanged, so serializers and legacy helpers
continue to read `frame.data.labels[0]`.

The result is not a `z.object()`, so it has no `.extend()` or `.pick()`. Compose
the resource schema first, then wrap it.

`defineMethod()` preserves the supplied configuration, schemas, and callbacks by
reference. It does not parse requests or invoke callbacks itself; the pipeline
provides that behavior. Existing controllers without schemas continue to use
`Controller` and `ControllerMethod` with their existing validation and cache
behavior.

## Develop

This is a monorepo package.

Follow the instructions for the top-level repo.

1. `git clone` this repo & `cd` into it as usual
2. Run `pnpm bootstrap` to install top-level dependencies.

## Test

- `pnpm build` compiles the package to `build/`
- `pnpm test` runs type checks and unit tests
- `pnpm lint` checks the source and tests
