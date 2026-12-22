---
"arcadekit": minor
---

Sound, on-screen controls, frame cost and working scene transitions for scenes on the kernel tree, and three fixes to how a view is asked for its children.

`Audio.cue(clip, options)` is one sound, started and forgotten: a handler passes it to `$.run`, it never fails the scene, it releases its voice when the sound ends and it outlives the scene that started it. A local scene that cues from `on` sounds a confirmed event exactly once, because the kernel delivers an event only on the tick a session confirms, so a prediction that is rolled back is never heard. `WebAudio.pauseWhileHidden(document)` suspends the device while the page is hidden and resumes only a device it suspended itself.

`Actions.press({ device, zone })` and `Actions.pointer(axis, { zone })` answer only inside their own region of the surface, which is the on-screen control the old `Input.zone` described: a zone is `{ x, y, width, height }` in fractions of the surface from its top left, a zoned press needs a pointer down inside it, and a zoned axis follows a finger dragged across it. The persisted `Actions.Source` codec now covers every source a seat can be bound to, including `PointerDown`, `Wheel` and the zones.

A renderer view reads `h.cost`, the milliseconds the previous draw of its surface took, which is the number `Quality.adaptive` samples.

Four fixes:

- A view is no longer asked for its children with neutral input, empty links and a placeholder tick. The commit hands it the routed input, the tick, the world and the links it already holds, and remembers what each view placed, so a child placed on a held action stays mounted instead of flickering once a tick, and the views are evaluated once per host tick instead of once per walk of the tree.
- A crossfade between two scenes of one surface now blends. It follows the scene that draws the surface's bottom layer, so a score or a toast drawn over a level neither holds the fade back nor starts one.
- An HTML view of a scene that declares actions keeps `h.input` as the HTML element of that name. A scene's routed actions are `h.actions` in an HTML view and stay `h.input` in a renderer view, which has no elements.
- One panel may draw two scenes on the same surface. A child's node keys carry its identity, so two players drawn by one panel no longer stop the host with a duplicate key.
