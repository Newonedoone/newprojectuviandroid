#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
vite="$repo_root/node_modules/.bin/vite"

if [[ ! -x "$vite" ]]; then
  echo "Vite is not installed. Run 'npm ci --ignore-scripts' from the repository root." >&2
  exit 2
fi

cd "$repo_root"
"$vite" build --config android/vite.config.ts
