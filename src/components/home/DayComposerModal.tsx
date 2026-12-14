import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import {
  createImageStatus,
  createTextStatus,
} from '@/services/api/statuses.api';
import { STATUS_BG_COLORS } from './StatusComposerModal';

/**
 * "Your Day" composer. A Day is an ordinary text/image status (shared
 * for 24 hours by the backend), so this reuses the exact same creation
 * APIs as the status composer — image via gallery with optional caption,
 * or text with a background color. Video creation is intentionally not
 * offered here.
 */

const MAX_TEXT_DAY_LENGTH = 500;
const MAX_IMAGE_CAPTION_LENGTH = 700;

type DayComposerModalProps = {
  visible: boolean;
  onClose: () => void;
  onPosted?: () => void;
};

type PickedImage = {
  uri: string;
  fileName: string;
  mimeType: string;
};

export function DayComposerModal({
  visible,
  onClose,
  onPosted,
}: DayComposerModalProps) {
  const theme = useTheme();
  const [content, setContent] = useState('');
  const [bgColor, setBgColor] = useState<string>(STATUS_BG_COLORS[0].hex);
  const [pickedImage, setPickedImage] = useState<PickedImage | null>(null);
  const [posting, setPosting] = useState(false);
  // Synchronous in-flight guard against double-tap duplicate uploads
  // (state only takes effect after a re-render).
  const publishingRef = useRef(false);
  const scrollRef = useRef<{
    scrollToEnd: (options?: { animated?: boolean }) => void;
  } | null>(null);
  const inputFocusedRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const maxChars = pickedImage ? MAX_IMAGE_CAPTION_LENGTH : MAX_TEXT_DAY_LENGTH;

  // Text colors must contrast with the chosen background: light
  // backgrounds (e.g. QMeet Lime #BFD535) need dark text.
  const bgHex = bgColor.replace('#', '');
  const bgLuminance =
    (0.2126 * parseInt(bgHex.slice(0, 2), 16) +
      0.7152 * parseInt(bgHex.slice(2, 4), 16) +
      0.0722 * parseInt(bgHex.slice(4, 6), 16)) /
    255;
  const composerPlaceholderColor = pickedImage
    ? theme.textSecondary
    : bgLuminance > 0.6
      ? 'rgba(23, 35, 44, 0.55)'
      : 'rgba(255,255,255,0.65)';
  const composerTextColor = pickedImage
    ? theme.text
    : bgLuminance > 0.6
      ? '#17232C'
      : '#FFFFFF';

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to add a photo Day.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setPickedImage({
      uri: asset.uri,
      fileName: asset.fileName || `day-${Date.now()}.jpg`,
      mimeType: asset.mimeType || 'image/jpeg',
    });
    setError(null);
  };

  const handleRemoveImage = () => {
    setPickedImage(null);
    setError(null);
  };

  const handlePublish = async () => {
    const trimmed = content.trim();
    if (posting || publishingRef.current) return;
    if (!trimmed && !pickedImage) {
      setError('Please enter some text or select a photo before sharing.');
      return;
    }

    publishingRef.current = true;
    setPosting(true);
    setError(null);
    setUploadProgress(0);

    try {
      if (pickedImage) {
        await createImageStatus(
          {
            uri: pickedImage.uri,
            fileName: pickedImage.fileName,
            mimeType: pickedImage.mimeType,
            caption: trimmed || undefined,
          },
          (pct) => setUploadProgress(pct)
        );
      } else {
        await createTextStatus({
          textContent: trimmed,
          backgroundColor: bgColor,
        });
      }

      setContent('');
      setPickedImage(null);
      setBgColor(STATUS_BG_COLORS[0].hex);
      setUploadProgress(0);
      onClose();
      onPosted?.();
    } catch (err) {
      setUploadProgress(0);
      setError(
        err instanceof Error ? err.message : 'Could not share your Day. Please try again.'
      );
    } finally {
      publishingRef.current = false;
      setPosting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close Day composer"
          />
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                Your Day
              </Text>
              <Pressable onPress={onClose} hitSlop={8}>
                <SymbolView
                  name={{ ios: 'xmark', android: 'close', web: 'close' }}
                  size={20}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            </View>

            <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
              Shared with everyone for 24 hours.
            </Text>

            <ScrollView
              ref={(node) => {
                scrollRef.current = node;
              }}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={() => {
                if (inputFocusedRef.current) {
                  scrollRef.current?.scrollToEnd({ animated: true });
                }
              }}>
              {pickedImage ? (
                <View style={styles.pickedWrap}>
                  <Image
                    source={{ uri: pickedImage.uri }}
                    style={styles.pickedPreview}
                    contentFit="cover"
                  />
                  <Pressable onPress={handleRemoveImage} style={styles.removeImgBtn}>
                    <SymbolView
                      name={{ ios: 'xmark', android: 'close', web: 'close' }}
                      size={16}
                      tintColor="#FFFFFF"
                    />
                  </Pressable>
                </View>
              ) : (
                <Pressable
                  onPress={handlePickImage}
                  style={[
                    styles.mediaBtn,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                    },
                  ]}>
                  <SymbolView
                    name={{
                      ios: 'photo.fill',
                      android: 'image',
                      web: 'image',
                    }}
                    size={18}
                    tintColor={Brand.colors.primaryRing}
                  />
                  <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                    Photo
                  </Text>
                </Pressable>
              )}

              <View
                style={[
                  styles.composerPreview,
                  !pickedImage && { backgroundColor: bgColor },
                  pickedImage && { backgroundColor: theme.backgroundElement },
                ]}>
                <TextInput
                  multiline
                  maxLength={maxChars}
                  placeholder={
                    pickedImage
                      ? 'Add a caption (optional)...'
                      : "Share what's on your mind..."
                  }
                  placeholderTextColor={composerPlaceholderColor}
                  value={content}
                  onChangeText={setContent}
                  onFocus={() => {
                    inputFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    inputFocusedRef.current = false;
                  }}
                  style={[
                    styles.composerInput,
                    {
                      color: composerTextColor,
                      minHeight: pickedImage ? 54 : 140,
                    },
                  ]}
                />
              </View>

              {!pickedImage ? (
                <View style={styles.swatchRow}>
                  <Text style={[styles.swatchLabel, { color: theme.textSecondary }]}>
                    Background
                  </Text>
                  {STATUS_BG_COLORS.map((s) => (
                    <Pressable
                      key={s.hex}
                      accessibilityLabel={s.label}
                      onPress={() => setBgColor(s.hex)}
                      style={[
                        styles.swatch,
                        { backgroundColor: s.hex },
                        bgColor === s.hex && {
                          borderColor: Brand.colors.primary,
                          borderWidth: 2,
                        },
                      ]}
                    />
                  ))}
                </View>
              ) : null}

              {error ? (
                <View style={styles.errorBanner}>
                  <Text style={[styles.errorText, { color: theme.error }]}>
                    {error}
                  </Text>
                </View>
              ) : null}

              {uploadProgress > 0 && uploadProgress < 100 ? (
                <View style={[styles.progressTrack, { backgroundColor: theme.backgroundElement }]}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${uploadProgress}%`, backgroundColor: Brand.colors.primary },
                    ]}
                  />
                </View>
              ) : null}

              <Pressable
                disabled={(!content.trim() && !pickedImage) || posting}
                onPress={handlePublish}
                style={[
                  styles.publishBtn,
                  {
                    backgroundColor: Brand.colors.primary,
                    opacity:
                      (!content.trim() && !pickedImage) || posting ? 0.5 : 1,
                  },
                ]}>
                {posting ? (
                  <ActivityIndicator
                    color={Brand.colors.primaryForeground}
                    size={16}
                  />
                ) : (
                  <Text style={styles.publishText}>Share Day</Text>
                )}
              </Pressable>

              <Text style={[styles.charCounter, { color: theme.textSecondary }]}>
                {content.length} / {maxChars}
              </Text>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 8,
    maxHeight: '85%',
    padding: 16,
  },
  modalHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 2,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    marginBottom: 4,
  },
  scrollContent: {
    paddingBottom: 20,
  },
  pickedWrap: {
    borderRadius: 14,
    height: 200,
    marginBottom: 10,
    overflow: 'hidden',
    position: 'relative',
  },
  pickedPreview: {
    backgroundColor: '#000000',
    height: '100%',
    width: '100%',
  },
  removeImgBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 999,
    height: 28,
    justifyContent: 'center',
    position: 'absolute',
    right: 8,
    top: 8,
    width: 28,
  },
  mediaBtn: {
    alignItems: 'center',
    borderRadius: 10,
    borderColor: '#00000000',
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  mediaBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  composerPreview: {
    borderRadius: 14,
    minHeight: 140,
    padding: 14,
  },
  composerInput: {
    fontSize: 15,
    fontWeight: '600',
    textAlignVertical: 'top',
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  swatchLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  swatch: { borderRadius: 999, height: 28, width: 28 },
  errorBanner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: 'rgba(220, 38, 38, 0.1)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(220, 38, 38, 0.3)',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  progressTrack: {
    borderRadius: 999,
    height: 4,
    marginTop: 8,
    overflow: 'hidden',
    width: '100%',
  },
  progressFill: { height: '100%' },
  publishBtn: {
    alignItems: 'center',
    borderRadius: 10,
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  publishText: {
    color: Brand.colors.primaryForeground,
    fontSize: 13,
    fontWeight: '700',
  },
  charCounter: {
    fontSize: 11,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
});
