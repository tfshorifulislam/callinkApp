const { withMainApplication } = require('expo/config-plugins');

const LIVEKIT_IMPORT = 'import com.livekit.reactnative.LiveKitReactNative';
const LIVEKIT_SETUP_CALL = 'LiveKitReactNative.setup(this)';

function addLiveKitSetupToMainApplication(contents) {
  let updated = contents;

  if (!updated.includes(LIVEKIT_IMPORT)) {
    updated = updated.replace(
      /^(package\s+[^\r\n]+\r?\n)/,
      `$1\n${LIVEKIT_IMPORT}\n`
    );
  }

  if (!updated.includes('LiveKitReactNative.setup(')) {
    if (updated.includes('loadReactNative(this)')) {
      updated = updated.replace(
        /(\s*)loadReactNative\(this\)/,
        `$1${LIVEKIT_SETUP_CALL}$1loadReactNative(this)`
      );
    } else {
      updated = updated.replace(
        /(override fun onCreate\(\)\s*\{\s*\r?\n\s*super\.onCreate\(\))/,
        `$1\n    ${LIVEKIT_SETUP_CALL}`
      );
    }
  }

  return updated;
}

module.exports = function withLiveKitAndroid(config) {
  return withMainApplication(config, (modConfig) => {
    if (modConfig.modResults.language === 'kt') {
      modConfig.modResults.contents = addLiveKitSetupToMainApplication(
        modConfig.modResults.contents
      );
    }
    return modConfig;
  });
};
