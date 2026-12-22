/** Mount a scene or composition on a browser surface. The host coordinates input, frame timing and resource cleanup. */
export * as BrowserHost from "./BrowserHost.js"
/** Sample keyboard, pointer and controller state into the input layout declared by a scene. */
export * as BrowserInput from "./BrowserInput.js"
/** Draw a scene with the browser’s 2D canvas, including sprites, text, paths and camera views. */
export * as Canvas from "./Canvas.js"
/** Define a rendering backend and connect its drawing operations to typed scene views. */
export * as Renderer from "./Renderer.js"
/** Reconcile keyed objects across frames and dispose of objects that leave the scene. */
export * as Retained from "./retained.js"
/** Provide a browser mixer and unlock playback in response to a user gesture. */
export * as WebAudio from "./WebAudio.js"
/** Acquire a WebGL surface and handle the lifetime of its graphics context. */
export * as WebGL from "./webgl.js"

/** Complete game logic with HTML and scoped renderer views. */
export * as Browser from "./Browser.js"

/** Complete the scene tree with HTML views and run it in a browser. Phase 6 renames this to `Browser`. */
export * as Screen from "./Screen.js"
