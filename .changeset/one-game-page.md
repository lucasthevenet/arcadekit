---
"arcadekit": minor
---

A page that is one game no longer needs a local scene of its own: `Screen.game(view, { seats, seed, props, label })` opens the simulation of a view as a local session and shows that view, whether it is a renderer panel or an HTML screen.

`Actions.BindingStore` has a default that keeps bindings for as long as the page is open, so `Screen.run` no longer asks every app for a store. Provide `Actions.layerBindings({ key })` to remember them.

`Story.run(...).send` fails when the scene it names does not exist, where it did nothing before.
