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
  createVideoStatus,
  MAX_STATUS_VIDEO_BYTES,
  MAX_STATUS_VIDEO_DURATION_SECONDS,
} from '@/services/api/statuses.api';
import { StatusVideoPlayer } from '@/components/shared/video/StatusVideoPlayer';

const MAX_TEXT_STATUS_LENGTH = 500;
const MAX_IMAGE_CAPTION_LENGTH = 700;

export const STATUS_BG_COLORS = [
  { hex: '#273A48', label: 'QMeet Slate' },
  { hex: '#17232C', label: 'Midnight' },
  { hex: '#BFD535', label: 'QMeet Lime' },
  { hex: '#0F766E', label: 'Deep Teal' },
  { hex: '#4F46E5', label: 'Indigo' },
  { hex: '#BE185D', label: 'Berry Rose' },
  { hex: '#B45309', label: 'Warm Amber' },
  { hex: '#334155', label: 'Graphite' },
] as const;

type StatusComposerModalProps = {
  visible: boolean;
  onClose: () => void;
  onStatusPosted?: () => void;
};

type MediaType = 'none' | 'image' | 'video';

type PickedMedia = {
  uri: string;
  fileName: string;
  mimeType: string;
  durationSeconds?: number;
  byteSize?: number;
  width?: number;
  height?: number;
};

export function StatusComposerModal({
  visible,
  onClose,
  onStatusPosted,
}: StatusComposerModalProps) {
  const theme = useTheme();
  const [content, setContent] = useState('');
  const [bgColor, setBgColor] = useState<string>(STATUS_BG_COLORS[0].hex);
  const [mediaType, setMediaType] = useState<MediaType>('none');
  const [pickedMedia, setPickedMedia] = useState<PickedMedia | null>(null);
  const [posting, setPosting] = useState(false);
  // Synchronous in-flight guard: `posting` state only takes effect after a
  // re-render, so two rapid Publish taps could both start an upload (each
  // issuing quota + authorize calls and tripping the authorize rate limit).
  // The ref flips immediately on the first tap and clears on completion, so
  // accidental double-taps are ignored while deliberate retries still work.
  const publishingRef = useRef(false);
  // Auto-scroll guard: while the text input is focused, keep the
  // growing input (and cursor) scrolled into view above the keyboard.
  const scrollRef = useRef<{
    scrollToEnd: (options?: { animated?: boolean }) => void;
  } | null>(null);
  const inputFocusedRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const maxChars = pickedMedia ? MAX_IMAGE_CAPTION_LENGTH : MAX_TEXT_STATUS_LENGTH;

  // Text/placeholder colors must contrast with the chosen background:
  // light backgrounds (e.g. QMeet Lime #BFD535) need dark text instead of
  // the white used on dark backgrounds.
  const bgHex = bgColor.replace('#', '');
  const bgLuminance =
    (0.2126 * parseInt(bgHex.slice(0, 2), 16) +
      0.7152 * parseInt(bgHex.slice(2, 4), 16) +
      0.0722 * parseInt(bgHex.slice(4, 6), 16)) /
    255;
  const composerPlaceholderColor = pickedMedia
    ? theme.textSecondary
    : bgLuminance > 0.6
      ? 'rgba(23, 35, 44, 0.55)'
      : 'rgba(255,255,255,0.65)';
  const composerTextColor = pickedMedia
    ? theme.text
    : bgLuminance > 0.6
      ? '#17232C'
      : '#FFFFFF';

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to post an Image Status.'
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

    let byteSize = typeof asset.fileSize === 'number' ? asset.fileSize : 0;
    if (byteSize <= 0) {
      try {
        const res = await fetch(asset.uri);
        const blob = await res.blob();
        byteSize = blob.size;
      } catch {
        byteSize = 0;
      }
    }

    setPickedMedia({
      uri: asset.uri,
      fileName: asset.fileName || `status-${Date.now()}.jpg`,
      mimeType: asset.mimeType || 'image/jpeg',
      byteSize,
    });
    setMediaType('image');
    setError(null);
  };

  const handlePickVideo = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to post a Video Status.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      videoMaxDuration: MAX_STATUS_VIDEO_DURATION_SECONDS,
      allowsEditing: false,
      // Preserve the original file: Passthrough skips any video
      // compression/re-encode, and Current representation avoids a
      // transcoding conversion when the asset can be read directly.
      // `shouldDownloadFromNetwork` lets iCloud-hosted originals be
      // fetched at full quality instead of a proxy copy.
      videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
      shouldDownloadFromNetwork: true,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];

    const durationSeconds =
      typeof asset.duration === 'number' && asset.duration > 0
        ? asset.duration / 1000
        : 0;
    if (durationSeconds <= 0) {
      Alert.alert('Invalid video', 'Could not determine video duration.');
      return;
    }
    if (durationSeconds > MAX_STATUS_VIDEO_DURATION_SECONDS) {
      Alert.alert(
        'Video too long',
        `Status videos must be ${MAX_STATUS_VIDEO_DURATION_SECONDS} seconds or shorter.`
      );
      return;
    }

    let byteSize = typeof asset.fileSize === 'number' ? asset.fileSize : 0;
    if (byteSize <= 0) {
      try {
        const res = await fetch(asset.uri);
        const blob = await res.blob();
        byteSize = blob.size;
      } catch {
        byteSize = 0;
      }
    }
    if (byteSize <= 0) {
      Alert.alert('Invalid video', 'Could not determine video file size.');
      return;
    }
    if (byteSize > MAX_STATUS_VIDEO_BYTES) {
      Alert.alert(
        'File too large',
        `Status videos must be ${MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB or smaller.`
      );
      return;
    }

    setPickedMedia({
      uri: asset.uri,
      fileName: asset.fileName || `status-${Date.now()}.mp4`,
      mimeType: asset.mimeType || 'video/mp4',
      durationSeconds,
      byteSize,
      width: asset.width || undefined,
      height: asset.height || undefined,
    });
    setMediaType('video');
    setError(null);
  };

  const handleRemoveMedia = () => {
    setPickedMedia(null);
    setMediaType('none');
    setError(null);
  };

  const handlePublish = async () => {
    const trimmed = content.trim();
    if (posting || publishingRef.current) return;
    if (!trimmed && !pickedMedia) {
      setError('Please enter some text or select media before publishing.');
      return;
    }

    publishingRef.current = true;
    setPosting(true);
    setError(null);
    setUploadProgress(0);

    try {
      if (mediaType === 'image' && pickedMedia) {
        await createImageStatus(
          {
            uri: pickedMedia.uri,
            fileName: pickedMedia.fileName,
            mimeType: pickedMedia.mimeType,
            caption: trimmed || undefined,
          },
          (pct) => setUploadProgress(pct)
        );
      } else if (mediaType === 'video' && pickedMedia) {
        // No client-side quota pre-check and no daily video cap on the
        // client: /authorize is the only gate, so a separate quota GET
        // would add a redundant request on every publish.
        await createVideoStatus(
          {
            uri: pickedMedia.uri,
            fileName: pickedMedia.fileName,
            mimeType: pickedMedia.mimeType,
            byteSize: pickedMedia.byteSize ?? 0,
            durationSeconds: pickedMedia.durationSeconds ?? 0,
            width: pickedMedia.width,
            height: pickedMedia.height,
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
      setPickedMedia(null);
      setMediaType('none');
      setBgColor(STATUS_BG_COLORS[0].hex);
      setUploadProgress(0);
      onClose();
      onStatusPosted?.();
    } catch (err) {
      setUploadProgress(0);
      setError(
        err instanceof Error ? err.message : 'Could not publish status. Please try again.'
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
      {/* Single keyboard-avoiding container: lifts the bottom-sheet
          card above the keyboard on both platforms (the Android
          Modal window does not resize with adjustResize, so
          Android needs the padding behavior too), and restores the
          normal layout when the keyboard closes. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={styles.modalBackdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close composer"
        />
        <View
          style={[
            styles.modalCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              New Status
            </Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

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
            {/* Media preview */}
            {pickedMedia ? (
              <View style={styles.pickedWrap}>
                {mediaType === 'video' ? (
                  <StatusVideoPlayer
                    uri={pickedMedia.uri}
                    style={styles.pickedPreview}
                    loop
                  />
                ) : (
                  <Image
                    source={{ uri: pickedMedia.uri }}
                    style={styles.pickedPreview}
                    contentFit="cover"
                  />
                )}
                <Pressable onPress={handleRemoveMedia} style={styles.removeImgBtn}>
                  <SymbolView
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    size={16}
                    tintColor="#FFFFFF"
                  />
                </Pressable>
              </View>
            ) : null}

            {/* Media picker buttons */}
            {!pickedMedia ? (
              <>
                <View style={styles.mediaBtnsRow}>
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

                  <Pressable
                    onPress={handlePickVideo}
                    style={[
                      styles.mediaBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <SymbolView
                      name={{
                        ios: 'video.fill',
                        android: 'videocam',
                        web: 'videocam',
                      }}
                      size={18}
                      tintColor={Brand.colors.primaryRing}
                    />
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Video
                    </Text>
                  </Pressable>
                </View>
                <Text
                  style={[styles.videoLimitHint, { color: theme.textSecondary }]}>
                  Videos up to {MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB and{' '}
                  {MAX_STATUS_VIDEO_DURATION_SECONDS} seconds, uploaded at
                  original quality.
                </Text>
              </>
            ) : null}

            {/* Text input (shown for text status, or caption for media) */}
            <View
              style={[
                styles.composerPreview,
                !pickedMedia && { backgroundColor: bgColor },
                pickedMedia && { backgroundColor: theme.backgroundElement },
              ]}>
              <TextInput
                multiline
                maxLength={maxChars}
                placeholder={
                  pickedMedia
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
                    minHeight: pickedMedia ? 54 : 140,
                  },
                ]}
              />
            </View>

            {/* Background color swatches (text status only) */}
            {!pickedMedia ? (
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
              disabled={(!content.trim() && !pickedMedia) || posting}
              onPress={handlePublish}
              style={[
                styles.publishBtn,
                {
                  backgroundColor: Brand.colors.primary,
                  opacity:
                    (!content.trim() && !pickedMedia) || posting ? 0.5 : 1,
                },
              ]}>
              {posting ? (
                <View style={styles.publishLoading}>
                  <ActivityIndicator
                    color={Brand.colors.primaryForeground}
                    size={16}
                    style={styles.publishSpinner}
                  />
                </View>
              ) : (
                <Text style={styles.publishText}>Publish</Text>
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
    gap: 12,
    padding: 16,
    maxHeight: '85%',
  },
  modalHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 4,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  scrollContent: {
    paddingBottom: 20,
  },
  pickedWrap: {
    borderRadius: 14,
    height: 200,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 10,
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
  mediaBtnsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  mediaBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flex: 1,
  },
  mediaBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  videoLimitHint: {
    fontSize: 11,
    marginBottom: 10,
    marginTop: -2,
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
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 8,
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
    overflow: 'hidden',
    width: '100%',
    marginTop: 8,
  },
  progressFill: { height: '100%' },
  publishBtn: {
    alignItems: 'center',
    borderRadius: 10,
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  publishLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  publishSpinner: {
    marginLeft: 0,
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
