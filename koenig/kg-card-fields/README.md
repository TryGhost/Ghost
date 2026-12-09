# Koenig Card Fields

The rich-text fields of Koenig cards, such as a callout's text or an image's
caption, in a form the editor and the server share.

A card field is kept in a Lexical named slot on the card's node, and saved as
HTML in a property of the card. This package holds what both sides need to
agree on for a saved post to come out the same whichever of them wrote it:

- `CARD_FIELDS`: which fields each card has, the nodes each field allows and
  how its saved HTML is cleaned
- `withCardFieldSlots`: gives a card class from `@tryghost/kg-default-nodes`
  its fields
- the codec between a field's slot and its saved HTML, and the theme the HTML
  is written with
- `registerCardFields`: the transforms that create a card's fields from the
  HTML it was stored with

`@tryghost/koenig-lexical` adds everything about editing a field in the
browser. Reading and writing HTML needs a DOM: the browser's, or `jsdom` set
up with `withDom` on a server.

## Develop

This package is part of the [Ghost monorepo](https://github.com/TryGhost/Ghost)
and resolves through the pnpm workspace. See the [Koenig README](../README.md)
for the shared build, test and release workflow.

## Test

- `pnpm test:unit` runs the unit tests
- `pnpm test` runs the unit and type tests
- `pnpm lint` runs the lint checks
