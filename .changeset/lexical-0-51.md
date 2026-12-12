---
"@tryghost/kg-default-nodes": minor
"@tryghost/kg-default-transforms": minor
"@tryghost/kg-html-to-lexical": minor
"@tryghost/kg-lexical-html-renderer": minor
"@tryghost/koenig-lexical": minor
---

Upgraded Lexical to 0.51.0, which publishes only ES modules; the CommonJS builds of the Koenig packages load it with Node's `require()` of ES modules. Stored `text`, `heading` and `quote` nodes load as Koenig's own nodes again, a heading stored with a tag outside h1-h6 loads as h2, a line break at the end of a card's text is saved with the `<br>` that makes it show, select-all followed by Backspace, Delete or cut leaves an empty paragraph whatever block came first, and "# " at the start of a quote still turns it into a heading
