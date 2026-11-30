#!/bin/sh
set -e
cd "$(dirname "$0")"
rm -rf dist docs && mkdir -p dist
npx esbuild src/main.js --bundle --minify --format=esm --target=es2020 --outdir=dist \
  --loader:.png=file --asset-names=assets/[name]-[hash] --log-level=warning
cp public/index.html dist/index.html
touch dist/.nojekyll
ls -la dist
# GitHub Pages serves the docs/ folder
cp -r dist docs
