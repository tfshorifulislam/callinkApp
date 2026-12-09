import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { createPost } from '@/services/api/posts.api';
import type { PostType } from '@/types/chat';

type CreatePostModalProps = {
  visible: boolean;
  onClose: () => void;
  onPostCreated?: () => void;
};

const MAX_POST_CONTENT_LENGTH = 500;

export function CreatePostModal({
  visible,
  onClose,
  onPostCreated,
}: CreatePostModalProps) {
  const theme = useTheme();
  const [content, setContent] = useState('');
  const [pickedMedia, setPickedMedia] = useState<{
    uri: string;
    fileName: string;
    mimeType: string;
  } | null>(null);
  const [postType, setPostType] = useState<PostType>('text');
  const [posting, setPosting] = useState(false);

  const handlePickMedia = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to add media to your post.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsEditing: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    const mimeType = asset.mimeType || 'image/jpeg';
    const type: PostType = mimeType.startsWith('video/') ? 'video' : 'image';
    const ext = mimeType.split('/').pop() ?? 'jpg';
    setPickedMedia({
      uri: asset.uri,
      fileName: asset.fileName || `post-${Date.now()}.${ext}`,
      mimeType,
    });
    setPostType(type);
  };

  const handleRemoveMedia = () => {
    setPickedMedia(null);
    setPostType('text');
  };

  const handlePublish = async () => {
    const trimmed = content.trim();
    if (posting) return;
    if (!trimmed && !pickedMedia) return;

    setPosting(true);
    try {
      await createPost({
        content: trimmed || undefined,
        type: postType,
        mediaUri: pickedMedia?.uri,
        mediaFileName: pickedMedia?.fileName,
        mediaMimeType: pickedMedia?.mimeType,
      });
      setContent('');
      setPickedMedia(null);
      setPostType('text');
      onClose();
      onPostCreated?.();
    } catch (err) {
      Alert.alert(
        'Could not create post',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setPosting(false);
    }
  };

  const maxChars = pickedMedia ? 700 : MAX_POST_CONTENT_LENGTH;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View
          style={[
            styles.modalCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              Create Post
            </Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}>
              <SymbolView
                name={{
                  ios: 'xmark',
                  android: 'close',
                  web: 'close',
                }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          {pickedMedia ? (
            <View style={styles.pickedWrap}>
              <View style={[styles.pickedPreview, { backgroundColor: theme.backgroundElement }]}>
                <SymbolView
                  name={{
                    ios: pickedMedia.mimeType.startsWith('video/')
                      ? 'video.fill'
                      : 'photo.fill',
                    android: pickedMedia.mimeType.startsWith('video/')
                      ? 'videocam'
                      : 'image',
                    web: pickedMedia.mimeType.startsWith('video/')
                      ? 'videocam'
                      : 'image',
                  }}
                  size={44}
                  tintColor={theme.textSecondary}
                />
              </View>
              <Pressable
                onPress={handleRemoveMedia}
                style={styles.removeImgBtn}>
                <SymbolView
                  name={{
                    ios: 'xmark',
                    android: 'close',
                    web: 'close',
                  }}
                  size={16}
                  tintColor="#FFFFFF"
                />
              </Pressable>
            </View>
          ) : null}

          <View
            style={[
              styles.composerPreview,
              !pickedMedia && { backgroundColor: theme.backgroundElement },
            ]}>
            <TextInput
              multiline
              maxLength={maxChars}
              placeholder={
                pickedMedia
                  ? 'Add a caption (optional)...'
                  : "What's on your mind?"
              }
              placeholderTextColor={theme.textSecondary}
              value={content}
              onChangeText={setContent}
              style={[
                styles.composerInput,
                {
                  color: theme.text,
                  minHeight: pickedMedia ? 54 : 140,
                },
              ]}
            />
          </View>

          {!pickedMedia ? (
            <View style={styles.mediaBtnRow}>
              <Pressable
                onPress={handlePickMedia}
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
                  Photo/Video
                </Text>
              </Pressable>
            </View>
          ) : null}

          <Text style={[styles.charCounter, { color: theme.textSecondary }]}>
            {content.length} / {maxChars}
          </Text>

          <Pressable
            disabled={(!content.trim() && !pickedMedia) || posting}
            onPress={handlePublish}
            style={[
              styles.publishBtn,
              {
                backgroundColor: Brand.colors.primary,
                opacity: (!content.trim() && !pickedMedia) || posting ? 0.5 : 1,
              },
            ]}>
            <Text style={styles.publishText}>
              {posting ? 'Posting…' : 'Publish'}
            </Text>
          </Pressable>
        </View>
      </View>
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
    maxHeight: '75%',
  },
  modalHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  pickedWrap: {
    borderRadius: 14,
    height: 180,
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
  mediaBtnRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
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
  charCounter: {
    fontSize: 11,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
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
});
