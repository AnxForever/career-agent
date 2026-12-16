#!/usr/bin/env bash
# Optional compatibility entry for Unix users. The shared launcher is native
# Node; Windows users run pnpm local-app or 启动CareerAgent.cmd directly.
set -euo pipefail
cd "$(dirname "$0")/.."
exec pnpm local-app "$@"
