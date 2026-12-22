---
"arcadekit": minor
---

Add `withAssets` to the renderer panels of the scene tree, and give a panel drawn inside another one the surface it is drawn on.

`Canvas.scene(logic).withAssets({ car: Art.car }).make({ view: h => h.image("car", { image: h.assets.car, ... }) })` names the manifest every draw of a panel needs, on all four renderers. `h.assets` holds each loaded value under its own name, and `Asset.Store` joins the panel's requirements, not the scene's, so the same logic serves a panel with a manifest and one without.

**The surface owns the lease, not the scene.** A panel with a `size` of its own acquires its manifest in that surface's scope before the first draw, so its first frame is never blank, and the lease ends when the surface closes. A panel without a size is drawn inside another panel's surface: that surface acquires the manifest the first time it draws the panel, the panel draws nothing until the values are in hand, and its siblings keep drawing meanwhile. A surface checks its leases at the first draw of each commit and gives back the lease of every panel it did not draw during the previous commit, so a panel that blinks for one commit keeps its manifest and one that leaves the tree gives it back; the store's idle cache usually answers the next acquisition at once.

**The placement pass has no assets.** The commit asks a view which children it places before anything is loaded, so `h.assets` holds no values there and a view must not decide its children from them.

An asset the store could not load is never swallowed: `Screen.run` now fails with `Asset.LoadError`, whichever panel declared it, while a view that throws while drawing still ends the host as a defect.

`h.size` in a panel without its own `size` is now the surface it is drawn on, in both passes, instead of `[0, 0]` while the commit asks it for children. `h.children.<name>(panel, { label })` and `h.place(panel, { label })` give that panel's canvas its accessible name, as `h.viewport` already did.
