#!/usr/bin/env bash
# Run from the new, extracted release on the existing beta Droplet.
set -euo pipefail
release=$(pwd -P)
config_dir=${DREAMSPACE_CONFIG_DIR:-$HOME/Dreamspace-Beta}
test -f "$release/dist/index.html" || { echo "Run this from the extracted release directory."; exit 1; }
test -s "$config_dir/.env" || { echo "Missing beta .env inside $config_dir."; exit 1; }
# Source-only GitHub deploys intentionally omit the release-specific invite hashes.
if [[ ! -s "$release/seed/beta-invitations.json" ]]; then
  install -m 600 "$config_dir/seed/beta-invitations.json" "$release/seed/beta-invitations.json"
fi
compose=(docker compose --project-name dreamspace-beta --env-file "$config_dir/.env" -f "$release/compose.yaml" -f "$release/compose.https.yaml")
"${compose[@]}" build app
"${compose[@]}" up -d --wait
"${compose[@]}" exec -T app node -e "fetch('http://127.0.0.1:3001/api/health').then(async r=>{console.log(await r.text());if(!r.ok)process.exitCode=1})"
echo "Activated $release with the existing dreamspace-beta data volume."
