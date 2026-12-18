---
"arcadekit": minor
---

Compose renderer screens and Effect UI in one browser scene. Use `h.viewport(Board)` for the current scene and `h.children.arena(Track)` for a bound child. Add a second camera with `{ input: false }`. The browser host draws all mounted views from the same session.

Replace `h.viewport(draw, options)` with a screen built by `Canvas.scene(logic).make`. Put controls on the screen and use `h.paint(key, draw)` inside its view for immediate 2D drawing. Run the browser scene against a container with `BrowserHost.run` or `BrowserHost.mountEffect`. A failed embedded renderer reports `Browser.ViewportError`.
