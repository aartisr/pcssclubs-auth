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

## Check public links and diagrams

Run `python3 scripts/check-public-links.py` before publishing. It checks local Pages files, page anchors, wiki targets, and that the Pages diagram copies match the source files in `docs/architecture/`. After Pages and the wiki have both been published, run `python3 scripts/check-public-links.py --live` to check the public destinations and document anchors. The [public link workflow](../.github/workflows/public-links.yml) checks source links on relevant pushes, checks live links after a successful Pages deployment, and repeats the live check weekly. An external site's network or access policy can affect a live check; investigate its response before changing an intended destination.

## Discoverability and attribution

The Pages site has a descriptive title and page summary, a canonical URL, a visible author link, Person and WebPage structured data, social sharing metadata, and an XML [sitemap](https://aartisr.github.io/pcssclubs-auth/sitemap.xml). The wiki and repository README link to the same author and main club website. Keep the author name and `https://ai-aarti.com/` link consistent whenever the public explanation changes.

The reusable [`submit-indexnow.mjs`](../scripts/submit-indexnow.mjs) script discovers every HTML page under `pages/`, including future nested pages, and builds the sitemap. Run `npm run indexnow:sitemap` before committing a new page. The Pages workflow rebuilds the sitemap before publishing and then verifies the public key file and every page before sending [IndexNow](https://www.indexnow.org/documentation) a bulk notification. The workflow treats a temporary IndexNow failure as informational so deployment still completes. To submit the currently published pages manually, run `npm run indexnow:submit`; `node scripts/submit-indexnow.mjs --dry-run` previews the exact URL list without contacting IndexNow. For another site you control, pass `--site`, `--dir`, and `--key-file` with a key file published on that same host.

The key in this repository is hosted at `aartisr.github.io/pcssclubs-auth/`, so it authorizes only URLs beneath that path. GitHub wiki pages are on `github.com`, and the main portal is on `pcssclubs.org`; neither host can be submitted with this key. Each would need its own key published on that host by its operator. IndexNow acknowledges receipt, not guaranteed crawling or indexing.

After publishing an update, confirm that the Pages URL, its social image, and its sitemap return HTTP 200. A maintainer who controls the `aartisr.github.io` property can add it to [Google Search Console](https://search.google.com/search-console/about) and [Bing Webmaster Tools](https://www.bing.com/webmasters/) and submit the sitemap. GitHub Pages is hosted in a project subdirectory, so a `robots.txt` placed in `pages/` would **not** become the host-root `https://aartisr.github.io/robots.txt` that crawlers normally check; do not treat a project-level file as a crawl directive for this host.

Search engines and AI answer systems choose when to crawl, index, rank, cite, or display an author. The site provides clear evidence and accessible content, but metadata cannot guarantee a result or a particular search snippet. The main `pcssclubs.org` website has a separate domain and needs its own search setup and sitemap.

## Review before calling either surface live

- Pages workflow succeeded, and the published URL opens without a 404.
- Wiki pages and sidebar are present at the GitHub wiki URL.
- Main website links point to `https://pcssclubs.org/`; the auth broker has its own domain.
- The site and wiki describe rollout status accurately; they do not imply that a specific production client passed sign-in tests.

---

Created by [Aarti S Ravikumar](https://ai-aarti.com/).
