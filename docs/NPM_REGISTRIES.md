# npm registries: local and Vercel

The committed `package-lock.json` resolves every package from `https://registry.npmjs.org/`. The repository does not track a project `.npmrc`, so Vercel's npm install and the Docker build use the public npm registry by default. `package.json` contains no Git, file, or private-registry dependency.

## Optum Artifactory for local development

If your workstation needs the Optum mirror, create a **local-only** project config:

```sh
cp .npmrc.local.example .npmrc
npm config get registry
npm ci
```

The registry command should show the Optum Artifactory URL from the template. The `.npmrc` file is ignored by Git and excluded from the Docker build context. Obtain any required authentication through your approved local npm credential setup; never add tokens to the template, package files, or Git. npm redirects public-registry lockfile URLs to the configured local mirror during installation. `npm ci` does not edit the committed lockfile.

When adding or updating dependencies, inspect `package-lock.json` before committing. If a local `npm install` records Artifactory URLs, restore public URLs by regenerating the lockfile with public registry access or by changing those `resolved` URLs back to the equivalent `https://registry.npmjs.org/` paths while retaining package versions and integrity hashes. Run `npm run check:dependency-sources` before committing.

To return to public npm locally, remove the ignored `.npmrc` and confirm `npm config get registry` reports `https://registry.npmjs.org/`.

## Vercel and production

Leave the Vercel Install Command at its npm default. Do not add `NPM_RC`, `NPM_CONFIG_REGISTRY`, an Artifactory token, or a private-registry install override in Vercel. The Git deployment cannot include the ignored local `.npmrc`; the Docker build excludes it too. Run `npm run check:dependency-sources` in CI to catch a lockfile that accidentally records a private registry after local dependency changes.

The npm registry choice only affects dependency installation. It does not change the broker's runtime storage requirement: Vercel Production must use PostgreSQL, not `AUTH_STORAGE=memory`.
