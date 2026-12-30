#!/usr/bin/env python3
"""Check the Pages site and wiki source; optionally verify published URLs."""

import argparse
import re
import sys
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urldefrag, urljoin, urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
PAGES = ROOT / "pages"
WIKI = ROOT / "wiki"
PAGE_URL = "https://aartisr.github.io/pcssclubs-auth/"
WIKI_URL = "https://github.com/aartisr/pcssclubs-auth/wiki/"


class HtmlLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.links = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.add(attrs["id"])
        for key in ("href", "src"):
            if key in attrs:
                self.links.append(attrs[key])


class TableLinks(HTMLParser):
    def __init__(self, page_url):
        super().__init__()
        self.page_url = page_url
        self.depth = 0
        self.links = set()

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.depth += 1
        elif tag == "a" and self.depth:
            href = dict(attrs).get("href")
            if href:
                self.links.add(urljoin(self.page_url, href))

    def handle_endtag(self, tag):
        if tag == "table":
            self.depth -= 1


def source_links():
    errors = []
    urls = set()
    for source in sorted(PAGES.rglob("*.html")):
        page = HtmlLinks()
        page.feed(source.read_text())
        page_url = urljoin(PAGE_URL, source.relative_to(PAGES).as_posix())
        for target in page.links:
            if target.startswith("#"):
                if target[1:] not in page.ids:
                    errors.append(f"Missing Pages anchor in {source.relative_to(PAGES)}: {target}")
            elif target.startswith("https://"):
                urls.add(target)
            elif target.startswith(("./", "../")):
                destination = urljoin(page_url, target)
                parsed = urlparse(destination)
                base = urlparse(PAGE_URL)
                if parsed.netloc != base.netloc or not parsed.path.startswith(base.path):
                    errors.append(f"Pages link escapes site in {source.relative_to(PAGES)}: {target}")
                    continue
                relative = parsed.path[len(base.path):]
                local = PAGES / relative
                if local.is_dir():
                    local /= "index.html"
                if not local.is_file():
                    errors.append(f"Missing Pages file in {source.relative_to(PAGES)}: {target}")
                if parsed.fragment and local.suffix == ".html":
                    linked = HtmlLinks()
                    linked.feed(local.read_text())
                    if parsed.fragment not in linked.ids:
                        errors.append(f"Missing Pages anchor in {source.relative_to(PAGES)}: {target}")
                urls.add(destination)
            else:
                errors.append(f"Unexpected Pages URL in {source.relative_to(PAGES)}: {target}")

    for source in sorted(WIKI.glob("*.md")):
        body = source.read_text()
        if "[[" in body:
            errors.append(f"Wiki-style link syntax in {source.name}; use standard Markdown links")
        for target in re.findall(r"\[[^\]]+\]\(([^)]+)\)", body):
            if target.startswith("https://"):
                urls.add(target)
            elif target.startswith("http://"):
                errors.append(f"Insecure wiki URL in {source.name}: {target}")
            elif not (WIKI / f"{target}.md").is_file():
                errors.append(f"Missing wiki page in {source.name}: {target}")
            else:
                urls.add(urljoin(WIKI_URL, target))

    for name in ("sitemap.xml", "social-card.png", "favicon.svg"):
        if not (PAGES / name).is_file():
            errors.append(f"Missing Pages asset: {name}")
        urls.add(urljoin(PAGE_URL, name))

    for entry in ET.parse(PAGES / "sitemap.xml").iter():
        if entry.tag.endswith("loc") and entry.text:
            urls.add(entry.text)

    for name in ("system-architecture.svg", "broker-components.svg"):
        published = PAGES / name
        source = ROOT / "docs" / "architecture" / name
        if not published.is_file() or not source.is_file():
            errors.append(f"Missing architecture diagram: {name}")
        elif published.read_bytes() != source.read_bytes():
            errors.append(f"Pages diagram differs from architecture source: {name}")

    return errors, urls


def live_check(url):
    request = Request(
        urldefrag(url).url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; PCSSClubsLinkAudit/1.0)"},
    )
    try:
        with urlopen(request, timeout=25) as response:
            body = response.read()
            content_type = response.headers.get("Content-Type", "")
            status = response.status
            page_url = response.url
    except HTTPError as error:
        return f"HTTP {error.code}: {url}"
    except (URLError, TimeoutError) as error:
        return f"Request failed ({error}): {url}"

    fragment = urlparse(url).fragment
    if url.rstrip("/") == WIKI_URL.rstrip("/"):
        table = TableLinks(page_url)
        table.feed(body.decode("utf-8", "ignore"))
        targets = re.findall(
            r"^\|.*\|\s*\[[^\]]+\]\(([^)]+)\)\s*\|$",
            (WIKI / "Home.md").read_text(),
            re.MULTILINE,
        )
        expected = {urljoin(WIKI_URL, target) for target in targets}
        if missing := expected - table.links:
            return f"Missing clickable wiki table links: {', '.join(sorted(missing))}"
    if fragment and "html" in content_type:
        destination = HtmlLinks()
        destination.feed(body.decode("utf-8", "ignore"))
        if fragment not in destination.ids and f"user-content-{fragment}" not in destination.ids:
            return f"Missing live anchor: {url}"
    if status != 200:
        return f"HTTP {status}: {url}"
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="check published URLs over HTTPS")
    args = parser.parse_args()
    errors, urls = source_links()
    if args.live:
        with ThreadPoolExecutor(max_workers=5) as pool:
            errors.extend(result for result in pool.map(live_check, sorted(urls)) if result)
    if errors:
        for error in errors:
            print(f"FAIL {error}", file=sys.stderr)
        return 1
    print(f"Checked local references and {len(urls)} unique URLs" + (" live" if args.live else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
