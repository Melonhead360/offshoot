#!/bin/sh
set -e
cd "$(dirname "$0")"
rm -rf dist docs && mkdir -p dist/app
V=$(date +%s)
# The trip planner app lives at /app/
npx esbuild src/main.js --bundle --minify --format=esm --target=es2020 --outdir=dist/app \
  --loader:.png=file --asset-names=assets/[name]-[hash] --log-level=warning
sed "s/main\.js\"/main.js?v=$V\"/; s/main\.css\"/main.css?v=$V\"/" public/index.html > dist/app/index.html
# The landing page lives at the site root
npx esbuild src/landing.js --bundle --minify --format=esm --target=es2020 --outdir=dist --log-level=warning
sed "s/landing\.js\"/landing.js?v=$V\"/; s/landing\.css\"/landing.css?v=$V\"/" public/landing.html > dist/index.html
touch dist/.nojekyll
# GitHub Pages serves the docs/ folder
cp -r dist docs
find dist -type f | sort
