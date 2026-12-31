// Определение платформы в renderer — через preload-мост @electron-toolkit
// (`window.electron.process.platform`, это process.platform Electron, не UA-снифф).
export const IS_MAC = window.electron.process.platform === 'darwin';
export const IS_ANDROID = window.__UVI_ANDROID__ === true;
