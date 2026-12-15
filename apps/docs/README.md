# Arcadekit documentation

The [Astro Starlight](https://starlight.astro.build/) docs have three sections. [Onboarding](src/content/docs/onboarding.mdx) teaches a first game, [Guides](src/content/docs/guides.mdx) lists topics and [Reference](src/content/docs/api.mdx) indexes the public API. The [gallery](src/games.ts) uses standalone browser builds, including local versions of the multiplayer examples. The site and its search index are static.

## Run locally

Use Node 24 and pnpm 11 from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run docs:dev
```

Open the address printed by Astro. Check `/onboarding/`, `/guides/` and `/api/` to see each sidebar. The interactive Gem Run tutorial lives at `/start/` and the gallery at `/examples/`. To check full-text search with Pagefind, preview the production build.

```sh
pnpm run docs:build
pnpm run docs:preview
```

Both development and production first build the four packages and generate the API reference and games. Astro watches guide content and components directly. Restart `docs:dev` after editing JSDoc, package exports, guide titles or topics, or standalone game code to refresh the generated pages and bundles.

## Write a guide or example

- Edit the tutorial in [start.mdx](src/content/docs/start.mdx). Both the running demo and the displayed source use [first-game.ts](src/first-game.ts). Keep the [onboarding lessons](src/content/docs/onboarding/) in sync with the scene.
- Register onboarding pages in [the sidebar configuration](astro.config.ts). The [route middleware](src/sidebar.ts) limits the sidebar and previous and next links to the current section.
- Write each guide in [src/content/docs/guides](src/content/docs/guides/). Use Markdown for text and code, or MDX to import an [interactive example](src/components/examples/) where the reader can try the concept. See [Navigation](src/content/docs/guides/navigation.mdx) for an example.
- For an interactive guide, copy the `sidebar` attributes from [Clips and animation state](src/content/docs/guides/animation.mdx) to mark the guide with a play icon. That guide also imports the example’s TypeScript file with `?raw` so the displayed code stays in sync with the running example.
- The filename sets the URL. Add a new guide’s slug to the reading order in [the catalog](src/catalog.ts). Set `title` and optionally `topics` in the guide’s frontmatter. For example, `topics: [core, browser]` links the guide to those API entry points in both directions. Use relative paths to link to repository files. The site resolves them to GitHub at build time.
- Add a standalone game to [games.ts](src/games.ts). The ID matches `examples/play-<id>.mjs` and its `dist/<id>.html` output. The first six slots have screenshots in `public/covers/`.
- Keep generated files out of commits. The generators own `src/content/docs/api/`, `src/generated/` and `public/play/`.

## Document an API

Write JSDoc on the public declaration. Put the module overview on its namespace export in the package entry point. Use a short summary, a category, the first release with that API, and a runnable example when helpful. See [Scene.define](../../packages/arcadekit/src/Scene.ts) and [Tick.fixed](../../packages/arcadekit/src/Tick.ts).

````ts
/**
 * Choose how many simulation steps to run per second.
 *
 * @example
 * ```ts
 * import { Tick } from "arcadekit"
 *
 * export const clock = Tick.fixed(60)
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
````

[The reference generator](scripts/reference.ts) uses the four package export maps, TypeDoc reflections and the emitted TypeScript declarations. This follows [Effect’s reference approach](https://github.com/Effect-TS/website/tree/main/packages/api-reference) while preserving the signatures of the published Arcadekit packages. The docs workspace uses TypeScript 6 for TypeDoc’s compiler API. The library build uses TypeScript 7.

The [package catalog](src/packages.ts) sets the categories for both the reference index and its sidebar. Register packages in `packageGroups` and assign new core entry points to `coreTopics`. Unassigned entry points appear under **Other**.

Each public namespace gets its own path under its entry point. For example, `/api/physics2d/body/` and `/api/physics3d/body/` have independent imports, symbols and source links. GitHub builds pin source links to the commit being built.

The build type-checks fenced `ts` and `typescript` examples under `@example` as separate modules, so include imports and declarations in each fence. [The site check](scripts/verify.ts) checks the rendered symbol anchors, local links and files, the search index, gallery routes and Cloudflare's per-file size limit.

## Deploy to Cloudflare

[The Alchemy stack](alchemy.run.ts) serves `apps/docs/dist` as static assets on the `arcadekit-docs` Worker at `workers.dev`. It uses the `prod` stage and Cloudflare-backed state. On first deployment, Alchemy can provision the shared `alchemy-state-store` Worker, its Durable Object and state secrets in Cloudflare Secrets Store.

1. Enable a `workers.dev` subdomain on the target account. Provide `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` through your environment or repository secrets. Use a token scoped to that account with permission to manage Workers and the Alchemy state resources, including Secrets Store.
2. Run `CI=true pnpm run docs:deploy` from the root to build, verify and deploy with the environment credentials. Alchemy prints the Worker URL. Never put credentials in `PUBLIC_` variables, page content or the repository.
3. Set `DOCS_SITE` to the public origin, including `https://`, for canonical links and a sitemap on subsequent builds. Leave it unset for a local build without a sitemap.

[The Documentation workflow](../../.github/workflows/docs.yml) verifies pull requests, pushes to `remake/effect-core` and `main`, and manual runs. Only a successful push or manual run on `main` deploys. Set the two repository secrets above and optionally the `DOCS_SITE` repository variable. Missing credentials leave a build-only result with a notice in the job summary. Pull requests never receive deployment credentials.
