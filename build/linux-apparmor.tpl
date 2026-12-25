abi <abi/4.0>,
include <tunables/global>

# Профиль electron-builder относится к бинарнику Electron рядом с лаунчером.
profile "${executable}" "/opt/${sanitizedProductName}/${executable}-bin" flags=(unconfined) {
  userns,
  include if exists <local/${executable}>
}
