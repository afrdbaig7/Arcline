#!/usr/bin/env bash
# Disposable monitoring stack for CI. Run from the repo root on a free Docker host.
set -euo pipefail
export ARCLINE_GRAFANA_PASSWORD="$(openssl rand -hex 24)"
stack=(docker compose -p "arcline-check-$(openssl rand -hex 6)" -f ops/dev.docker-compose.yml -f ops/monitoring.yml)
"${stack[@]}" config --quiet
trap '"${stack[@]}" down -v' EXIT
"${stack[@]}" up -d --no-deps jaeger prometheus grafana
"${stack[@]}" exec -T prometheus /bin/promtool check config /etc/prometheus/prometheus.yml

for url in http://localhost:9090/-/ready http://localhost:16686/api/services http://localhost:3100/api/health; do
  curl --retry 12 --retry-connrefused --retry-delay 2 --max-time 8 -fsS "$url" >/dev/null
done
grafana() {
  curl -fsS --max-time 10 -u "admin:$ARCLINE_GRAFANA_PASSWORD" "http://localhost:3100/api/$1"
}
for source in arcline-metrics arcline-traces; do
  grafana "datasources/uid/$source" | jq -e '.url | length > 0' >/dev/null
done
for board in arcline-exchange arcline-integrity; do
  dashboard=$(grafana "dashboards/uid/$board")
  jq -e '.dashboard.panels | length > 0' <<<"$dashboard" >/dev/null
  # A fresh instance has no orders. A valid expression still returns success.
  queries=$(jq -r '.dashboard.panels[].targets[].expr' <<<"$dashboard")
  while read -r expr; do
    curl -fsS --max-time 10 -G --data-urlencode "query=$expr" http://localhost:9090/api/v1/query |
      jq -e '.status == "success"' >/dev/null
  done <<<"$queries"
  echo "Verified $board"
done
