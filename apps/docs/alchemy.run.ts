import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

export default Alchemy.Stack(
  "ArcadekitDocs",
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function*() {
    const site = yield* Cloudflare.Worker("Docs", {
      name: "arcadekit-docs",
      workersDev: true,
      assets: {
        directory: "./dist",
        htmlHandling: "force-trailing-slash",
        notFoundHandling: "404-page"
      }
    })
    return { url: site.url }
  })
)
