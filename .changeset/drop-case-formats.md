---
"@tryghost/kg-default-nodes": patch
"@tryghost/kg-html-to-lexical": patch
"@tryghost/koenig-lexical": patch
---

Fixed pasted or imported text with a `text-transform` style keeping an uppercase, lowercase or capitalize format that the editor doesn't show or let writers remove; card text saved it as `text-transform`, so the site showed the text in a different case from the editor
