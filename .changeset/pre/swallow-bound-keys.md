---
"arcadekit": minor
---

`Browser.run` keeps only the keys a seat drives an action with from the browser. It used to keep Tab, Space, Backspace and the arrows on every page, so Tab could not reach a button. The host follows rebinding. `swallow` still replaces the list.

A button, link or `<summary>` reached with the keyboard now keeps Space and Enter, and the game does not hear them. After a click, those keys go to the game when it binds them and no longer press the button as well.

Arrow keys scroll the page again in a game that does not bind them. Pass `swallow` with the keys to keep if your page reads them itself.
