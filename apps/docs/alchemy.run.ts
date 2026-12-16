import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"
import { domain } from "./src/catalog.ts"

// Keep the production stack and resource IDs so the existing Worker retains its domain.
export default Alchemy.Stack(
  "arcadekit-docs",
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function*() {
    const stage = yield* Alchemy.Stage
    const site = yield* Cloudflare.Website.StaticSite("Docs", {
      domain: stage === "prod" ? domain : undefined,
      // The build job supplies the finished files. Check them again after download.
      command: "node scripts/verify.ts",
      outdir: "dist",
      memo: false,
      assets: {
        htmlHandling: "force-trailing-slash",
        notFoundHandling: "404-page"
      }
    })
    return { url: site.url }
  })
)
