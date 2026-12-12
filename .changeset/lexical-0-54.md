---
"@tryghost/kg-default-nodes": minor
"@tryghost/kg-default-transforms": minor
"@tryghost/kg-html-to-lexical": minor
"@tryghost/kg-lexical-html-renderer": minor
"@tryghost/koenig-lexical": minor
---

Upgraded Lexical to 0.54.0. Typing with a card such as a divider selected now types into a paragraph after the card, instead of losing the text or typing it backwards at the start of the post; typing with an image or other captioned card selected still types into its caption. HTML conversion keeps the spaces around `<strike>`, `<font>` and similar elements and the formats of nested spans, and a card's right-to-left text that starts with an emoji or symbol is saved as right-to-left
