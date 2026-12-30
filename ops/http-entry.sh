#!/bin/sh
# Fail fast if something goes wrong
set -e

if [ "${CEX_MIGRATE:-}" = "1" ]; then
  echo "Applying committed migrations..."
  (cd packages/db && bunx prisma migrate deploy)
fi

echo "Running Prisma generate..."
bun run db:generate

echo "Starting http backend..."
bun run http:run
