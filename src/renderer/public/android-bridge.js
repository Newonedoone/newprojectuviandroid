(() => {
  const uiLanguageListeners = new Set();

  const createDomain = (domain) =>
    new Proxy(
      {},
      {
        get(_target, method) {
          if (typeof method !== 'string') return undefined;
          if (domain === 'settings' && method === 'onUiLanguageChanged') {
            return (callback) => {
              uiLanguageListeners.add(callback);
              return () => uiLanguageListeners.delete(callback);
            };
          }
          if (method.startsWith('on')) {
            return () => {
              throw new Error(`Android event is not ported yet: ${domain}.${method}`);
            };
          }
          return (...args) => {
            try {
              const response = JSON.parse(
                window.UviAndroid.invoke(domain, method, JSON.stringify(args)),
              );
              if (response.error) return Promise.reject(new Error(response.error));
              if (domain === 'settings' && method === 'setUiLanguage') {
                for (const listener of uiLanguageListeners) listener(response.value);
              }
              return Promise.resolve(response.value);
            } catch (error) {
              return Promise.reject(error);
            }
          };
        },
      },
    );

  window.__UVI_ANDROID__ = true;
  window.electron = {
    process: { platform: window.UviAndroid.getPlatform() },
  };
  window.api = {};

  const apis = {
    electronTheme: 'theme',
    electronAvatar: 'avatar',
    electronAvatars: 'avatars',
    electronCharacter: 'character',
    electronCompanion: 'companion',
    electronSession: 'session',
    electronModules: 'modules',
    electronSearch: 'search',
    electronAgent: 'agent',
    electronApproval: 'approval',
    electronSettings: 'settings',
    electronScheduler: 'scheduler',
    electronMcp: 'mcp',
    electronSpeakers: 'speakers',
    electronAnimations: 'animations',
    electronLipSync: 'lipsync',
    electronOpenAni: 'openani',
    electronIdleAnimations: 'idle-animations',
    electronSkills: 'skills',
    electronTray: 'tray',
    electronChatWindow: 'chat-window',
    electronAppFocus: 'app-focus',
    electronUpdates: 'updates',
    electronMigration: 'migration',
    electronAppMenu: 'app-menu',
    electronProfiles: 'profiles',
  };

  for (const [name, domain] of Object.entries(apis)) {
    window[name] = createDomain(domain);
  }
})();
