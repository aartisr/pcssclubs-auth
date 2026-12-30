# Publish the GitHub Pages site and wiki

The public overview in [`pages/`](../pages/) points visitors to the main [Pioneer Clubs website](https://pcssclubs.org/). The wiki pages in [`wiki/`](../wiki/) provide task-focused guidance. Neither surface is the authentication service itself; `auth.pcssclubs.org` is a separate deployment.

## 1. Publish GitHub Pages

The repository contains [`.github/workflows/pages.yml`](../.github/workflows/pages.yml). It publishes only the static `pages/` folder, so environment files and server code are not uploaded as Pages content.

1. In the `aartisr/pcssclubs-auth` repository, open **Settings → Pages**.
2. Set **Build and deployment → Source** to **GitHub Actions**.
3. Push the workflow and site files to `main`, or run **Publish GitHub Pages** from the Actions tab after they are on GitHub.
4. Check that the workflow succeeds and open `https://aartisr.github.io/pcssclubs-auth/`. Confirm the main-site buttons lead to `https://pcssclubs.org/` and that the layout works on a phone.

GitHub's [publishing-source guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) covers repository settings. Keep the Pages project at its `github.io` address; do not assign `pcssclubs.org` or `auth.pcssclubs.org` to this informational site.

## 2. Publish the wiki

1. In **Settings → General → Features**, enable **Wikis** if needed.
2. Open the repository's **Wiki** tab and create the first page named **Home**. GitHub creates the separate `.wiki.git` repository after an initial page exists.
3. Authenticate Git for the `aartisr` account, then run `bash scripts/publish-wiki.sh` from this repository root. The script copies the pages in `wiki/`, commits them as `aartisr`, and pushes the wiki's default branch. It leaves any other existing wiki pages intact.
4. Open `https://github.com/aartisr/pcssclubs-auth/wiki` and check the sidebar, every page, and the links back to [Pioneer Clubs](https://pcssclubs.org/).

GitHub's [wiki guide](https://docs.github.com/en/communities/documenting-your-project-with-wikis/adding-or-editing-wiki-pages) explains the separate wiki Git repository. The files in `wiki/` are the editable source; changes to them do **not** publish to the GitHub wiki until the script is run and its push succeeds.

## Review before calling either surface live

- Pages workflow succeeded, and the published URL opens without a 404.
- Wiki pages and sidebar are present at the GitHub wiki URL.
- Main website links point to `https://pcssclubs.org/`; the auth broker has its own domain.
- The site and wiki describe rollout status accurately; they do not imply that a specific production client passed sign-in tests.
