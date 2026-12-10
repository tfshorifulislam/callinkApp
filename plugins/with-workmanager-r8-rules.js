const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

// WorkManager (pulled in via Notifee -> work-runtime 2.8.0 -> room-runtime
// 2.5.0) instantiates its Room database and InputMerger subclasses
// reflectively at startup. Room's consumer rule
// (-keep class * extends androidx.room.RoomDatabase) does not retain the
// no-arg constructors under R8 full mode, so a release/preview APK built
// without these rules crashes immediately in
// androidx.startup.WorkManagerInitializer with:
//   Failed to create an instance of class
//   androidx.work.impl.WorkDatabase.canonicalName
// This plugin re-applies the rules on every prebuild (EAS regenerates the
// gitignored android/ directory, so a manual edit there is lost).
const KEEP_RULES = `
# WorkManager (via Notifee) uses Room 2.5.0, whose consumer keep rule
# (-keep class * extends androidx.room.RoomDatabase) does not retain the
# no-arg constructor under R8 full mode. Room instantiates the generated
# WorkDatabase_Impl reflectively, so R8 stripping <init>() crashes startup
# in androidx.startup.WorkManagerInitializer. Keep the reflective constructors.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
`;

const ROOM_KEEP_RULE = '-keep class * extends androidx.room.RoomDatabase';

module.exports = function withWorkManagerR8Rules(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const proguardPath = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro'
      );
      const existing = fs.existsSync(proguardPath)
        ? fs.readFileSync(proguardPath, 'utf8')
        : '';
      if (!existing.includes(ROOM_KEEP_RULE)) {
        const separator = existing.endsWith('\n') || existing === '' ? '' : '\n';
        fs.writeFileSync(proguardPath, `${existing}${separator}${KEEP_RULES}`);
      }
      return modConfig;
    },
  ]);
};
