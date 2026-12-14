const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

// Release-size optimizations applied to the generated android/gradle.properties
// on every prebuild (the android/ directory is generated and gitignored, so
// these must live in a plugin rather than in hand-edited gradle files).
//
// - reactNativeArchitectures: ship arm64-v8a (all modern phones) + x86_64
//   (emulators) instead of also carrying armeabi-v7a and x86.
// - expo.gif.enabled / expo.webp.enabled: all image rendering goes through
//   expo-image (Glide), never React Native's <Image>, so the Fresco GIF/WebP
//   decoder libraries are dead weight.
// - expo.camera.*-scanner-enabled: the app only uses Camera for calls; it
//   never scans barcodes or documents, so drop ML Kit barcode/document
//   scanner natives and models (expo-camera falls back to compileOnly deps).
//   Note: expo modules ship as prebuilt AARs in SDK 58, so expo-camera's
//   build.gradle never runs and the properties above have no effect on their
//   own. The exclusions appended to app/build.gradle below enforce the same
//   result (runtime-identical to expo-camera's compileOnly mode) regardless.
// - shrinkResources + bundleCompression: strip unused resources and deflate
//   the Hermes bundle inside release artifacts.
// - expo.useLegacyPackaging: compress native libraries in the APK instead
//   of storing them uncompressed. This only affects the sideloaded APK file
//   size (trade-off: libraries are extracted at install time); AAB/Play
//   delivery is unchanged.
const PROPERTIES = [
  ['reactNativeArchitectures', 'arm64-v8a,x86_64'],
  ['expo.gif.enabled', 'false'],
  ['expo.webp.enabled', 'false'],
  ['expo.camera.barcode-scanner-enabled', 'false'],
  ['expo.camera.document-scanner-enabled', 'false'],
  ['android.enableShrinkResourcesInReleaseBuilds', 'true'],
  ['android.enableBundleCompression', 'true'],
  ['expo.useLegacyPackaging', 'true'],
];

function setGradleProperty(modResults, key, value) {
  const existing = modResults.find(
    (entry) => entry && entry.type === 'property' && entry.key === key
  );
  if (existing) {
    existing.value = value;
  } else {
    modResults.push({ type: 'property', key, value });
  }
}

module.exports = function withAppSizeOptimizations(config) {
  config = withGradleProperties(config, (modConfig) => {
    for (const [key, value] of PROPERTIES) {
      setGradleProperty(modConfig.modResults, key, value);
    }
    return modConfig;
  });

  return withAppBuildGradle(config, (modConfig) => {
    const exclusions = `
    // Added by with-app-size-optimizations: the app never scans barcodes or
    // documents (expo-camera is used for calls only). Exclude ML Kit
    // barcode/document scanner modules from the app runtime classpath —
    // same runtime result as expo-camera's compileOnly fallback, but
    // effective even though expo modules are consumed as prebuilt AARs.
    configurations.all {
        exclude group: 'com.google.android.gms', module: 'play-services-code-scanner'
        exclude group: 'com.google.mlkit', module: 'barcode-scanning'
        exclude group: 'com.google.mlkit', module: 'barcode-scanning-common'
        exclude group: 'com.google.android.gms', module: 'play-services-mlkit-barcode-scanning'
        exclude group: 'androidx.camera', module: 'camera-mlkit-vision'
        exclude group: 'com.google.android.gms', module: 'play-services-mlkit-document-scanner'
    }
`;
    if (!modConfig.modResults.contents.includes('play-services-code-scanner')) {
      modConfig.modResults.contents += exclusions;
    }
    return modConfig;
  });
};
