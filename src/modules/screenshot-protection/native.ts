import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type NativeScreenshotProtectionModule = {
  enable(tag: string): Promise<void>;
  disable(tag: string): Promise<void>;
  isProtected(): Promise<boolean>;
};

let cachedNativeModule: NativeScreenshotProtectionModule | null | undefined;

export function getScreenshotProtectionNativeModule(): NativeScreenshotProtectionModule | null {
  if (Platform.OS !== 'android') {
    return null;
  }
  if (cachedNativeModule === undefined) {
    cachedNativeModule =
      requireOptionalNativeModule<NativeScreenshotProtectionModule>(
        'QMeetScreenshotProtection'
      );
  }
  return cachedNativeModule;
}
