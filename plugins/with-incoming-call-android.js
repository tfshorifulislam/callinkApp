const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
} = require('expo/config-plugins');

const SERVICE_NAME = '.QMeetFirebaseMessagingService';
const MESSAGING_ACTION = 'com.google.firebase.MESSAGING_EVENT';

function buildFirebaseServiceSource(androidPackage) {
  return `package ${androidPackage}

import com.google.firebase.messaging.RemoteMessage
import expo.modules.incomingcall.IncomingCallManager
import expo.modules.notifications.service.ExpoFirebaseMessagingService

class QMeetFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val type = remoteMessage.data["type"]
    when (type) {
      "incoming_call" -> {
        IncomingCallManager.handleIncomingCallPush(applicationContext, remoteMessage.data)
        return
      }
      "call_ended", "call_cancelled" -> {
        IncomingCallManager.handleCallEndedPush(applicationContext, remoteMessage.data)
        return
      }
    }
    super.onMessageReceived(remoteMessage)
  }

  override fun onNewToken(token: String) {
    super.onNewToken(token)
  }
}
`;
}

module.exports = function withIncomingCallAndroid(config) {
  config = withAndroidManifest(config, (modConfig) => {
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
      (entry) => entry.$ && entry.$['android:name'] === SERVICE_NAME
    );
    if (!service) {
      service = {
        $: {
          'android:name': SERVICE_NAME,
          'android:exported': 'false',
        },
        'intent-filter': [
          {
            $: { 'android:priority': '0' },
            action: [{ $: { 'android:name': MESSAGING_ACTION } }],
          },
        ],
      };
      mainApplication.service.push(service);
    } else {
      service.$['android:exported'] = 'false';
      service['intent-filter'] = [
        {
          $: { 'android:priority': '0' },
          action: [{ $: { 'android:name': MESSAGING_ACTION } }],
        },
      ];
    }

    return modConfig;
  });

  config = withAppBuildGradle(config, (modConfig) => {
    const dep = '    implementation("com.google.firebase:firebase-messaging:25.0.1")';
    if (!modConfig.modResults.contents.includes('com.google.firebase:firebase-messaging')) {
      modConfig.modResults.contents = modConfig.modResults.contents.replace(
        /dependencies\s*\{/,
        `dependencies {\n${dep}`
      );
    }
    return modConfig;
  });

  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const androidRoot = modConfig.modRequest.platformProjectRoot;
      const androidPackage =
        AndroidConfig.Package.getPackage(modConfig) || 'com.beesky.app';
      const packagePath = androidPackage.split('.').join(path.sep);

      // 1. Generate QMeetFirebaseMessagingService inside :app so it has
      // direct access to both ExpoFirebaseMessagingService and IncomingCallManager.
      const serviceDir = path.join(
        androidRoot,
        'app',
        'src',
        'main',
        'java',
        packagePath
      );
      fs.mkdirSync(serviceDir, { recursive: true });
      fs.writeFileSync(
        path.join(serviceDir, 'QMeetFirebaseMessagingService.kt'),
        buildFirebaseServiceSource(androidPackage),
        'utf8'
      );

      const rawDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(rawDir, { recursive: true });
      let kept = 'incoming_call_tone,message_tone,outgoing_call_tone';
      const appConfigPath = path.join(projectRoot, 'app.json');
      if (fs.existsSync(appConfigPath)) {
        const appConfig = JSON.parse(fs.readFileSync(appConfigPath, 'utf8'));
        const plugins = appConfig?.expo?.plugins ?? [];
        const entry = plugins.find(
          (plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) === 'expo-notifications'
        );
        const options = Array.isArray(entry) ? entry[1] : entry;
        const sounds = options?.sounds;
        if (Array.isArray(sounds) && sounds.length > 0) {
          kept = sounds
            .map((sound) => path.basename(sound).replace(/\.[^.]+$/, ''))
            .map((name) => `@raw/${name}`)
            .join(',');
        }
      }
      fs.writeFileSync(
        path.join(rawDir, 'keep.xml'),
        `<resources xmlns:tools="http://schemas.android.com/tools"\n  tools:keep="${kept},@drawable/notification_icon" />\n`,
        'utf8'
      );

      return modConfig;
    },
  ]);
};
