#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
wiki_source="$repo_root/wiki"
wiki_remote="https://github.com/aartisr/pcssclubs-auth.wiki.git"
scratch_dir="$(mktemp -d)"
trap 'rm -rf "$scratch_dir"' EXIT

if [[ ! -f "$wiki_source/Home.md" || ! -f "$wiki_source/_Sidebar.md" ]]; then
  echo "Wiki source is incomplete." >&2
  exit 1
fi

if ! git clone --quiet "$wiki_remote" "$scratch_dir/wiki"; then
  echo "The GitHub wiki is unavailable. Enable Wikis and create its first Home page, then authenticate Git and retry." >&2
  exit 1
fi

cp "$wiki_source"/*.md "$scratch_dir/wiki/"
git -C "$scratch_dir/wiki" add -- '*.md'

if git -C "$scratch_dir/wiki" diff --cached --quiet; then
  echo "Wiki is already up to date."
  exit 0
fi

git -C "$scratch_dir/wiki" -c user.name=aartisr -c user.email=aartisr@users.noreply.github.com commit -m "Publish PCSS Clubs Auth wiki"
git -C "$scratch_dir/wiki" push
echo "Wiki published: https://github.com/aartisr/pcssclubs-auth/wiki"
