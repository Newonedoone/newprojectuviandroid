#!/bin/bash
set -eu

# Имя в ярлыке, /usr/bin и AppRun одно и то же. Раскрываем цепочку
# ссылок update-alternatives, не меняя рабочий каталог пользователя.
launcher=$(readlink -f -- "$0")

# Явный выбор режима и служебные запуски Electron оставляем как есть.
probe=true
for arg in "$@"; do
  case "$arg" in
    --) break ;;
    --ozone-platform|--ozone-platform=*|--type|--type=*) probe=false; break ;;
  esac
done

# DISPLAY может остаться от недоступного X-сервера. Если соединения
# нет, Electron сам выберет доступный режим, как при обычном запуске.
if [[ $probe == true && -z ${ELECTRON_RUN_AS_NODE:-} && -n ${DISPLAY:-} ]] &&
  "${launcher%/*}/resources/uvi-window-list" --check-x11 >/dev/null 2>&1; then
  set -- --ozone-platform=x11 "$@"
fi

# Сохраняем путь запуска в argv[0] для app.relaunch() после обновления deb.
exec -a "$launcher" "${launcher}-bin" "$@"
