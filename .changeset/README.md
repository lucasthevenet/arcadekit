# Releasing Arcadekit

The [release workflow](../.github/workflows/release.yml) runs on pushes to `main`. Pull requests continue to get separate [pkg.pr.new previews](../README.md#try-a-pull-request).

## Prepare a release

1. Run `pnpm changeset` from the workspace root. Select the affected packages, choose a bump and describe the user-visible change. Include migration instructions for breaking changes.
2. Run `pnpm changeset status --verbose` to preview the release. Commit the generated file in `.changeset/` with the change.
3. Merge the change to `main`. Changesets collects pending changes in the **Release Arcadekit** PR. It runs `pnpm run version-packages` to update manifests, changelogs and the lockfile.
4. Review and merge the release PR when you want to publish. CI builds the packages, checks types, runs the unit tests and packs the tarballs. A separate job publishes those tarballs and creates Git tags and GitHub releases.

The [fixed group](config.json) keeps `arcadekit`, `@arcadekit/devtools`, `@arcadekit/gpu`, `@arcadekit/jolt`, `@arcadekit/pixi` and `@arcadekit/three` on the same version. Each adapter requires that exact core version. The root workspace and docs site are private.

## Configure publishing

- In GitHub **Settings → Actions → General → Workflow permissions**, enable **Allow GitHub Actions to create and approve pull requests** so the workflow can open the release PR.
- For each existing package on npm, configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions, owner `lucasthevenet`, repository `arcadekit` and workflow `release.yml`. Leave the environment blank and allow direct `npm publish`. Only the publish job can request an OIDC token.
- For packages that need a first publish before trusted publishing is available, set the Actions secret `NPM_TOKEN` to a short-lived granular npm token with publish access to those packages or their scope and permission to bypass interactive 2FA. Configure trusted publishing after the first release and remove the secret. The token is available only to the publish step. `1.0.0-alpha.3` is the first release of `@arcadekit/devtools`, `@arcadekit/gpu` and `@arcadekit/jolt`, so it needs the token.

## Alpha and stable releases

While `.changeset/pre.json` specifies `alpha`, Changesets prepares [prereleases](https://changesets.dev/guide/prereleases). Install the newest one with `pnpm add arcadekit@alpha`. The existing stable core stays on `latest`.

When ready for 1.0, run `pnpm changeset pre exit`. Review the accumulated release notes in `.changeset/pre/` and commit the exit flag with any edits. Merge that change to `main` and review the resulting stable release PR. Merging that PR publishes `1.0.0` to `latest`.

## Retry a release

After fixing a failed publish, run **Actions → npm release → Run workflow** on `main`. Changesets compares the package versions with npm and skips versions already published. With no pending changesets or unpublished versions, the workflow does nothing.
