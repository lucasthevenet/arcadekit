# Arcadekit documentation

The [Astro Starlight](https://starlight.astro.build/) docs have three sections. [Onboarding](src/content/docs/onboarding.mdx) teaches a first game, [Guides](src/content/docs/guides.mdx) lists topics and [Reference](src/content/docs/api.mdx) indexes the public API. The [gallery](src/games.ts) lists the playable games. Each is a package in [examples](../../examples/README.md). The site and its search index are static.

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

Both development and production first build the library packages and generate the API reference and games. Astro watches guide content and components directly. Restart `docs:dev` after editing JSDoc, package exports, guide titles or topics, or the code of an example game to refresh the generated pages and bundles.

## Write a guide or example

- Edit the tutorial in [start.mdx](src/content/docs/start.mdx). Both the running demo and the displayed source use [first-game.ts](src/first-game.ts). Keep the [onboarding lessons](src/content/docs/onboarding/) in sync with the scene.
- Register onboarding pages in [the sidebar configuration](astro.config.ts). The [route middleware](src/sidebar.ts) limits the sidebar and previous and next links to the current section.
- Write each guide in [src/content/docs/guides](src/content/docs/guides/). Use Markdown for text and code, or MDX to import an [interactive example](src/components/examples/) where the reader can try the concept. See [Navigation](src/content/docs/guides/navigation.mdx) for an example.
- For an interactive guide, copy the `sidebar` attributes from [Clips and animation state](src/content/docs/guides/animation.mdx) to mark the guide with a play icon. That guide also imports the example’s TypeScript file with `?raw` so the displayed code stays in sync with the running example.
- Wrap the demo in [Example](src/components/examples/Example.astro) for a shared sound preference and feedback on range inputs and Reset. Call [`sound`](src/components/examples/sounds.ts) from a control handler or when playback crosses an event. Keep it out of simulation and drawing code so scrubbing doesn’t replay game events.
- The filename sets the URL. Add a new guide’s slug to the reading order in [the catalog](src/catalog.ts). Set `title` and optionally `topics` in the guide’s frontmatter. For example, `topics: [core, browser]` links the guide to those API entry points in both directions. Use relative paths to link to repository files. The site resolves them to GitHub at build time.
- Add a game to the gallery in [games.ts](src/games.ts). The ID is the name of its package folder in `examples/`. The package needs a `build` script that writes a static site with relative asset URLs to `dist/`. [The games script](scripts/games.ts) runs it and copies the folder to `public/play/<id>/`. Add a 1200 by 600 cover at `public/covers/<id>.jpg`.
- Keep generated files out of commits. The generators own `src/content/docs/api/`, `src/generated/` and `public/play/`.

## Document an API

Write JSDoc on the public declaration. Put the module overview on its namespace export in the package entry point. Use a short summary, a category, the first release with that API, and a runnable example when helpful. See [Scene.simulation](../../packages/arcadekit/src/Scene.ts) and [Tick.fixed](../../packages/arcadekit/src/Tick.ts).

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

[The reference generator](scripts/reference.ts) uses the package export maps, TypeDoc reflections and the emitted TypeScript declarations. This follows [Effect’s reference approach](https://github.com/Effect-TS/website/tree/main/packages/api-reference) while preserving the signatures of the published Arcadekit packages. The docs workspace uses TypeScript 6 for TypeDoc’s compiler API. The library build uses TypeScript 7.

Register packages in `packageGroups` in the [package catalog](src/packages.ts). Each public import path gets its own section in the package index and sidebar. The root `arcadekit` exports appear under **Core**. New subpaths appear automatically, with their modules sorted alphabetically.

Each public namespace gets its own path under its entry point. For example, `/api/physics/2d/body/` and `/api/physics/3d/body/` have independent imports, symbols and source links. GitHub builds pin source links to the commit being built.

The build type-checks fenced `ts` and `typescript` examples under `@example` as separate modules, so include imports and declarations in each fence. [The site check](scripts/verify.ts) checks the rendered symbol anchors, local links and files, the search index, gallery routes and Cloudflare's per-file size limit.

## Deploy to Cloudflare

The [Documentation workflow](../../.github/workflows/docs.yml) publishes [arcadekit.dev](https://arcadekit.dev) after a successful build on each push to `main`, including merges. To redeploy the current version, run **Documentation** manually on `main`. Pull requests and other branches only build and verify the site.

The deploy job uses the `production` GitHub environment. Only the Alchemy step receives `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. It verifies the downloaded site against its symbol index and uploads `dist/` to the existing Cloudflare Worker. Missing credentials fail the deployment.

The [Alchemy stack](alchemy.run.ts) keeps the `arcadekit-docs` stack, `prod` stage and `Docs` resource tied to the existing Cloudflare state. Astro uses the [same domain](src/catalog.ts) for canonical URLs and the sitemap. For a local production deployment, provide the same credentials in your shell and run `CI=true pnpm run docs:deploy` from the repository root.
