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
        AndroidConfig.Package.getPackage(modConfig) || 'com.qmeet.app';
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

      // 2. Copy QMeet incoming ringtone asset into res/raw and protect it from
      // R8 resource shrinking via res/raw/keep.xml (since lookup uses getIdentifier).
      const srcTone = path.join(
        projectRoot,
        'assets',
        'sounds',
        'incoming-call-tone.mp3'
      );
      const rawDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'raw');
      fs.mkdirSync(rawDir, { recursive: true });
      if (fs.existsSync(srcTone)) {
        fs.copyFileSync(srcTone, path.join(rawDir, 'incoming_call_tone.mp3'));
      }
      fs.writeFileSync(
        path.join(rawDir, 'keep.xml'),
        `<resources xmlns:tools="http://schemas.android.com/tools"\n  tools:keep="@raw/incoming_call_tone,@raw/assets_sounds_incomingcalltone,@drawable/notification_icon" />\n`,
        'utf8'
      );

      return modConfig;
    },
  ]);
};
