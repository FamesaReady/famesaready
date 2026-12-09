#!/usr/bin/env bash
# Builds the two files to hand over:
#   deliverables/famesa-ready-site.zip      the website, ready for Netlify (index.html at the top level)
#   deliverables/famesa-ready-platform.zip  the whole project (site, database, functions, tests, docs)
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf deliverables && mkdir -p deliverables
(cd site && zip -qr ../deliverables/famesa-ready-site.zip . -x '.*')
(cd site && zip -q ../deliverables/famesa-ready-site.zip _headers)
zip -qr deliverables/famesa-ready-platform.zip README.md package.json package-lock.json docs site supabase tests tools \
  -x 'tests/shots/*' -x '*/node_modules/*' -x '*.DS_Store'
unzip -l deliverables/famesa-ready-site.zip | grep -E ' (index\.html|_headers|admin/index\.html|assets/js/config\.js)$'
ls -la deliverables
