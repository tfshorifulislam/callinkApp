const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const NOTIFEE_FOREGROUND_SERVICE = 'app.notifee.core.ForegroundService';
const FOREGROUND_SERVICE_TYPES = 'microphone|camera';
const TOOLS_NAMESPACE = 'http://schemas.android.com/tools';

module.exports = function withNotifeeForegroundService(config) {
  return withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    if (manifest.$ && !manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = TOOLS_NAMESPACE;
    }

    const mainApplication = AndroidConfig.Manifest.getMainApplication(
      modConfig.modResults
    );
    if (!mainApplication) {
      return modConfig;
    }

    if (!Array.isArray(mainApplication.service)) {
      mainApplication.service = [];
    }

    let service = mainApplication.service.find(
      (entry) => entry.$ && entry.$['android:name'] === NOTIFEE_FOREGROUND_SERVICE
    );
    if (!service) {
      service = { $: { 'android:name': NOTIFEE_FOREGROUND_SERVICE } };
      mainApplication.service.push(service);
    }

    service.$['android:exported'] = 'false';
    service.$['android:foregroundServiceType'] = FOREGROUND_SERVICE_TYPES;
    service.$['tools:replace'] = 'android:foregroundServiceType';

    return modConfig;
  });
};
