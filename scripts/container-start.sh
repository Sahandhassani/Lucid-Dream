#!/bin/sh
set -eu
node scripts/seed-beta.mjs
exec node server/index.mjs
