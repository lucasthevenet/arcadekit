/** Say how a node looks in HTML, mount a page and run it at a fixed rate. */
export * as Browser from "./Browser.js"
/** Draw nodes with the browser’s 2D canvas, including sprites, text, paths and camera views. */
export * as Canvas from "./Canvas.js"
/** Nodes that draw themselves with any renderer: sprites, shapes, text and a camera. */
export * as Draw2D from "./Draw2D.js"
/** Turn CSS colours, texts and images into what a renderer can upload to a graphics card. */
export * as Pictures from "./pictures.js"
/** Write a renderer of your own: its canvas, its shapes and the nodes that draw them. */
export * as Renderer from "./Renderer.js"
/** Reconcile keyed objects across frames and dispose of objects that are gone. */
export * as Retained from "./retained.js"
/** Play the sounds of a page on the device of a browser, from the first gesture of the player on. */
export * as WebAudio from "./WebAudio.js"
/** Acquire a WebGL surface and handle the lifetime of its graphics context. */
export * as WebGL from "./webgl.js"
