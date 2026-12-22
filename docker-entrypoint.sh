#!/bin/sh
# ⛔ Order matters, and every step must fail loudly BEFORE the server listens.
# A failed migration that still started the server would promote a broken
# container while the old one is torn down. Exiting non-zero here means Docker
# restarts and the previous container keeps serving.
set -eu

DB_PATH="${DATABASE_URL:-/data/blog.db}"
LITESTREAM_CONFIG="${LITESTREAM_CONFIG:-/etc/litestream.yml}"

log() { echo "[entrypoint] $*"; }

replication_configured() {
	[ -n "${R2_BUCKET:-}" ] && [ -n "${R2_ACCOUNT_ID:-}" ] &&
		[ -n "${R2_ACCESS_KEY_ID:-}" ] && [ -n "${R2_SECRET_ACCESS_KEY:-}" ]
}

# ⭐ MiO's "empty queue URL means no queue" pattern: with no R2 credentials the
# container still runs, just without replication. That is what lets a fresh
# clone and the CI smoke test work with no secrets at all.
if ! replication_configured; then
	log "R2 is not configured - starting WITHOUT replication."
	log "⚠️ Nothing is being backed up. Set R2_* in .env.prod to enable it."
	node /app/migrate.cjs
	log "starting server (no replication)"
	exec node server.js
fi

# --- restore -------------------------------------------------------------
# Only when the database is absent. Restoring over an existing file would
# discard whatever the running site has written since.
if [ -f "$DB_PATH" ]; then
	log "database exists at $DB_PATH - not restoring"
else
	log "no database at $DB_PATH - attempting restore from R2"
	if litestream restore -config "$LITESTREAM_CONFIG" -if-replica-exists "$DB_PATH"; then
		if [ -f "$DB_PATH" ]; then
			log "restored from R2"
		else
			log "no replica found - starting from an empty database (first deploy)"
		fi
	else
		log "⛔ restore FAILED - refusing to start with a possibly-incomplete database"
		exit 1
	fi
fi

# --- migrate -------------------------------------------------------------
log "applying migrations"
node /app/migrate.cjs

# --- replicate + serve ---------------------------------------------------
# ⛔ The -exec form couples replication's lifetime to the server's: litestream
# exits when node exits, and node's exit code is litestream's. A sidecar can
# outlive or predecease the server silently, which is the failure mode that
# would leave the site up and unreplicated.
log "starting litestream + server"
exec litestream replicate -config "$LITESTREAM_CONFIG" -exec "node server.js"
