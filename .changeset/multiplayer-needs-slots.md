---
"@tryghost/koenig-lexical": minor
---

Changed `enableMultiplayer` on `KoenigComposer` to take effect only with `cardFieldMode="slots"`. Collaboration syncs the main document, so text in a card's nested editor stayed on the client that typed it; without slots the editor now runs without collaboration and logs an error. Added a `multiplayerProviderFactory` prop for a host that supplies its own provider in place of the y-websocket one.
