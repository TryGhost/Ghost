# Analytics shaping prototype

**Prototype branch only (`zach-analytics-proto`). Never merge this folder, or
the lines marked `SHAPING PROTOTYPE ONLY` in `main.tsx` and `routes.tsx`, to
`main`.**

This branch is the rough, holistic pass for the Admin 7 Analytics UI update
(Linear project P-DES-385). It edits the real Analytics components; the pieces
that work get rebuilt on `main` as small PRs behind a private flag.

The prototype always shows **Exploration 3** (see below): open Analytics, or
any post's analytics, and it's there.

The branch `zach-analytics-proto-all-explorations` keeps the fuller version:
Explorations 1, 2 and 4, the menu's View list, the patterns page and the
release plan.

## Prototype menu

Hover the bottom-right corner for the beaker (`menu.tsx`). It holds the fake
data's **Data size** (see Fake data). It's its own React root, mounted by
`mount-menu.tsx`, so the screens never know it's there. It stays visible
while the data isn't the default Mid, as a reminder.

## Two switches

**Main's real switch.** The `admin7Design` Labs flag is Admin 7's single
bucket flag for everything queued for the next public release (see the
Admin 7.0 Design project in Linear). Admin passes it to `ShadeApp`, which
writes `data-admin7-design="true"` or `"false"` on the app root and on
portals. Components read it with `useShade().admin7Design`, and CSS selects
`[data-admin7-design='true']`. Keep the flag **on** in Labs, so the frame,
palette, typography and members pages show the real Admin 7 look.

**The prototype's switch.** `view.ts` sets `data-analytics-proto` on
`<html>` before Admin renders, which turns the prototype's analytics changes
on. The prototype's pieces read it:

- Shared Shade components read it with `useRootFlag('analytics-proto')`
  (`clients/shade/src/hooks/use-root-flag.ts`), and with the `analytics-proto:`
  Tailwind variant.
- Style-only changes switch values (fill, curve, gridlines), never structure.
  Structural changes get a whole new component beside the old one, switched
  in one place.
- Lines marked `ANALYTICS PROTOTYPE` are the ones a PR carries over. In a
  PR, `useRootFlag('analytics-proto')` becomes `useShade().admin7Design` and
  `analytics-proto:` becomes a `[data-admin7-design='true']` selector. When a
  slice is ready to release, it moves to its own private
  `admin7[feature-name]` flag to dogfood, then graduates.

## Exploration 3

Open layouts across Analytics in member detail's styles. Overview has the
latest post, Top posts as Posts rows and help links; Web traffic,
Newsletters and Growth have their own versions. Its post analytics is laid
out like member detail: a header with the actions in line with the
breadcrumbs that collapses on scroll, open sections, and a right column with
the post's details and its gift link.

It lives in `explorations/exploration-3/`, with the parts of Exploration 1 it
was built on in `exploration-3/base/`. It's loose and scrappy on purpose and
never ships: it rearranges the real components freely, copies a screen's
data logic, and overrides styles with its own CSS. Its commits say
"exploration". When a direction gets the go-ahead, its ideas are rebuilt in
release shape and its folder is deleted.

It swaps screens by route path (`explorations/index.ts`):

- `/analytics` screens: the `analytics` route in `routes.tsx` renders
  `AnalyticsSwap` (`swaps/analytics-swap.tsx`) where it used to render
  `<Outlet />`.
- A post's analytics tabs: `posts/analytics/routes.tsx` renders the swaps in
  `swaps/post-analytics-swap.tsx`, and `post-analytics-header.tsx` picks the
  exploration's header.

It can also restyle any screen without swapping it: `data-shaping-view` on
`<html>` is `exploration-3`, so CSS scoped to
`[data-shaping-view='exploration-3']` applies. `StatsContent` carries a
`data-stats-content` hook for this.

## Fake data

The menu's **Data size** chips choose which publisher the analytics numbers
describe: **Empty** (no data yet), **Small**, **Mid** (the default) or
**Large**. Unpicking the chosen chip turns the fakes off, so the screens
show this site's own data. Changing it reloads the page. So every screen can
be checked at every scale without Tinybird or seeded data
(`data/scenario.ts`).

- `data/profiles.ts`: each scenario's numbers (today's totals and rates).
  Tweak these to tune a scenario.
- `data/generate.ts`: turns a profile into daily series, posts, sends,
  sources and locations for any date range. Seeded, so a day's numbers match
  everywhere.
- `data/handlers.ts`: answers the Analytics screens' requests in the real
  API's shapes: Ghost's stats endpoints, the latest post and the made-up
  posts the screens link to, and Tinybird (`config.stats`, its token and each
  pipe). Anything else reaches the real Ghost.
- `data/install.ts`: wraps `fetch` before Admin renders (called from
  `main.tsx`).

While faking, the settings Analytics checks (web analytics, paid members,
member sources, email open and click tracking) read as on, and are stripped
from settings saves so they never reach the database. So Settings shows them
as on, and toggling them there won't stick until no size chip is picked.
