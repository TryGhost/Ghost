---
"@tryghost/koenig-lexical": minor
---

Added a `cardFieldMode` prop to `KoenigComposer` and `EmailEditor`. With `cardFieldMode="slots"` a card's rich-text fields are kept in the main document in place of a nested editor per field, so they share the document's undo history. The default, `"nested"`, is the behaviour before this change, and a post saved either way opens the other way.
