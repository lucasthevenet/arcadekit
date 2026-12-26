/** Say how a node looks in HTML, mount a page and run it at a fixed rate. */
export * as Browser from "./Browser.js"
/** Draw nodes with the browser’s 2D canvas, including sprites, text, paths and camera views. */
export * as Canvas from "./Canvas.js"
/** Nodes that draw themselves with any renderer: sprites, shapes, text and a camera. */
export * as Draw2D from "./Draw2D.js"
/** Turn CSS colours, texts and images into what a renderer can upload to a graphics card. */
export * as Pictures from "./pictures.js"
/** Define a rendering backend and connect its drawing operations to typed views of nodes. */
export * as Renderer from "./Renderer.js"
/** Reconcile keyed objects across frames and dispose of objects that are gone. */
export * as Retained from "./retained.js"
/** Provide a browser mixer and unlock playback in response to a user gesture. */
export * as WebAudio from "./WebAudio.js"
/** Acquire a WebGL surface and handle the lifetime of its graphics context. */
export * as WebGL from "./webgl.js"
