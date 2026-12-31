#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "$script_dir/.." && pwd)"
project_dir="${1:-$repo_root/android}"
gradle_task="${2:-assembleDebug}"

if [[ ! "$gradle_task" =~ ^[A-Za-z0-9:_-]+$ ]]; then
  echo "Gradle task must contain only letters, digits, ':', '_' or '-'." >&2
  exit 2
fi

if [[ ! -d "$project_dir" ]]; then
  echo "Android project directory not found: $project_dir" >&2
  exit 2
fi
project_dir="$(cd -- "$project_dir" && pwd)"

if [[ ! -f "$project_dir/settings.gradle" && ! -f "$project_dir/settings.gradle.kts" ]]; then
  echo "No Gradle settings file found in: $project_dir" >&2
  exit 2
fi

if [[ "$project_dir" == "$repo_root/android" ]]; then
  "$repo_root/scripts/build-android-renderer.sh"
fi

cd "$project_dir"
if [[ -f ./gradlew ]]; then
  chmod +x ./gradlew
  gradle_command=(./gradlew)
elif command -v gradle >/dev/null 2>&1; then
  gradle_command=(gradle)
else
  echo "Gradle wrapper or system Gradle is required." >&2
  exit 2
fi

"${gradle_command[@]}" \
  --no-daemon \
  --stacktrace \
  --init-script "$repo_root/scripts/gradle-non-google.init.gradle" \
  "$gradle_task"

find "$project_dir" -type f -path '*/build/outputs/apk/*/*.apk' -print
