/** A co-op run. Joining its room is the scene's Layer, not these rules. */
import { App, View } from "arcadekit";

export const CoopWorld = App.define({
  plugins: [View.plugin],
});
