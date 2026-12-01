---
"arcadekit": minor
---

`Browser.presses(buttons)` is a Stream of each press of one of the buttons, read from the page's devices once per repaint, with no app: for the menus that the keys or a gamepad navigate before any run is made. It listens through `Input.Source` for as long as the Stream runs and reads once per frame of `Driver.Display`, which `Browser.runMain` and `Browser.layer` provide. A button counts once in a frame, however many of its codes went down, and one already held when the Stream starts counts once it is let go and pressed again. Nothing breaks.
