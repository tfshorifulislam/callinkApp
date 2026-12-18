import { useAudioPlayer, useAudioPlayerStatus, type AudioSource } from 'expo-audio';
import { Image } from 'expo-image';
import { createVideoPlayer, type VideoThumbnail } from 'expo-video';
import {
  Download,
  ExternalLink,
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileVideoCamera,
  Lock,
  Pause,
  Play,
  Presentation,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import { ManagedRemoteImage } from '@/components/shared/ManagedRemoteImage';
import { Brand } from '@/constants/brand';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { resolveAttachmentUrl } from '@/services/api/messages.api';
import {
  ensureAttachmentLocalFile,
  getCachedAttachmentUriSync,
} from '@/services/chat/attachment-files';
import type { Message } from '@/types/chat';
import {
  classifyAttachment,
  formatAttachmentBytes,
  formatMediaDuration,
  isLocalAttachmentUri,
  resolveImagePreviewSourceMode,
  type AttachmentCategory,
  type AttachmentVisualMeta,
} from './attachment-helpers';
import { AudioWaveformBar } from './AudioWaveformBar';
import { EncryptedAttachmentImage } from './EncryptedAttachmentImage';

type ChatThemeColors = ReturnType<typeof useTheme>;

const CATEGORY_ICON_MAP: Record<AttachmentCategory, LucideIcon> = {
  image: FileImage,
  video: FileVideoCamera,
  audio: FileMusic,
  pdf: FileText,
  document: FileText,
  spreadsheet: FileSpreadsheet,
  presentation: Presentation,
  archive: FileArchive,
  code: FileCode,
  file: File,
};

type SurfacePalette = {
  cardBg: string;
  cardBorder: string;
  actionBg: string;
  pillBg: string;
  trackBg: string;
};

function getSurfacePalette(
  isMine: boolean,
  isDark: boolean,
  theme: ChatThemeColors
): SurfacePalette {
  if (isMine) {
    return isDark
      ? {
          cardBg: 'rgba(15, 23, 42, 0.50)',
          cardBorder: 'rgba(255, 255, 255, 0.14)',
          actionBg: 'rgba(255, 255, 255, 0.10)',
          pillBg: 'rgba(255, 255, 255, 0.10)',
          trackBg: 'rgba(255, 255, 255, 0.18)',
        }
      : {
          cardBg: 'rgba(255, 255, 255, 0.78)',
          cardBorder: 'rgba(39, 58, 72, 0.11)',
          actionBg: 'rgba(39, 58, 72, 0.08)',
          pillBg: 'rgba(39, 58, 72, 0.07)',
          trackBg: 'rgba(39, 58, 72, 0.14)',
        };
  }
  return isDark
    ? {
        cardBg: 'rgba(15, 23, 42, 0.46)',
        cardBorder: 'rgba(255, 255, 255, 0.10)',
        actionBg: 'rgba(255, 255, 255, 0.09)',
        pillBg: 'rgba(255, 255, 255, 0.09)',
        trackBg: 'rgba(255, 255, 255, 0.16)',
      }
    : {
        cardBg: theme.backgroundElement,
        cardBorder: theme.border,
        actionBg: 'rgba(39, 58, 72, 0.06)',
        pillBg: 'rgba(39, 58, 72, 0.06)',
        trackBg: theme.border,
      };
}

export function AttachmentTypeBadge({
  meta,
  isDark,
  size = 44,
}: {
  meta: AttachmentVisualMeta;
  isDark: boolean;
  size?: number;
}) {
  const Icon = CATEGORY_ICON_MAP[meta.category];
  const accent = isDark ? meta.accentColorDark : meta.accentColor;
  const bg = isDark ? meta.softBgDark : meta.softBgLight;
  const iconSize = Math.round(size * 0.48);

  return (
    <View
      style={[
        styles.typeBadgeBox,
        {
          width: size,
          height: size,
          borderRadius: Math.max(10, Math.round(size * 0.27)),
          backgroundColor: bg,
        },
      ]}>
      <Icon size={iconSize} color={accent} strokeWidth={2} />
      <View style={[styles.typeExtTag, { backgroundColor: accent }]}>
        <Text numberOfLines={1} style={styles.typeExtTagText}>
          {meta.extLabel.slice(0, 4)}
        </Text>
      </View>
    </View>
  );
}

function ActionStatusButton({
  isDownloading,
  isSaved,
  palette,
  theme,
  size = 32,
}: {
  isDownloading: boolean;
  isSaved: boolean;
  palette: SurfacePalette;
  theme: ChatThemeColors;
  size?: number;
}) {
  return (
    <View
      style={[
        styles.actionCircle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: isSaved
            ? palette.actionBg
            : palette.actionBg,
        },
      ]}>
      {isDownloading ? (
        <ActivityIndicator size="small" color={Brand.colors.primaryRing} />
      ) : isSaved ? (
        <ExternalLink size={Math.round(size * 0.46)} color={theme.text} strokeWidth={2} />
      ) : (
        <Download
          size={Math.round(size * 0.46)}
          color={theme.textSecondary}
          strokeWidth={2}
        />
      )}
    </View>
  );
}

export type AttachmentCardProps = {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  isMine: boolean;
  theme: ChatThemeColors;
  authToken: string | null;
  isDownloading: boolean;
  downloadProgress?: number;
  isDownloaded?: boolean;
  onOpenAttachment: (
    attachment: NonNullable<Message['attachment']>,
    e2eeMedia?: Message['e2eeMedia']
  ) => void;
  onPressImage?: (
    attachment: NonNullable<Message['attachment']>,
    e2eeMedia?: Message['e2eeMedia'],
    localUri?: string | null
  ) => void;
  onLongPress?: () => void;
};

/**
 * Modern conversation attachment card supporting images, videos (with cached/local
 * frame thumbnails & duration), inline waveform audio playback, PDFs, Office
 * documents, archives, and generic files with E2EE & cache awareness.
 */
export function AttachmentCard({
  attachment,
  e2eeMedia,
  isMine,
  theme,
  authToken,
  isDownloading,
  downloadProgress,
  isDownloaded = false,
  onOpenAttachment,
  onPressImage,
  onLongPress,
}: AttachmentCardProps) {
  const isDark = useColorScheme() === 'dark';
  const { width: windowWidth } = useWindowDimensions();
  const cardWidth = Math.min(258, Math.max(194, Math.round(windowWidth * 0.64)));

  const displayFileName = e2eeMedia?.fileName || attachment.fileName || 'Attachment';
  const displayMime = e2eeMedia?.mimeType || attachment.mimeType;
  const displayBytes = e2eeMedia?.byteSize || attachment.byteSize;
  const attachmentUrl = resolveAttachmentUrl(attachment.url);
  const isLocal = isLocalAttachmentUri(attachment.url);
  const isE2ee = Boolean(e2eeMedia);
  const meta = classifyAttachment(displayMime, displayFileName);
  const palette = getSurfacePalette(isMine, isDark, theme);

  const [cachedLocalUri, setCachedLocalUri] = useState<string | null>(null);

  useEffect(() => {
    if (isLocal) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const found = getCachedAttachmentUriSync(attachment.id, displayFileName, isE2ee);
      if (active) {
        setCachedLocalUri(found);
      }
    });
    return () => {
      active = false;
    };
  }, [attachment.id, displayFileName, isE2ee, isDownloaded, isLocal]);

  const effectiveLocalUri = isLocal ? attachment.url : cachedLocalUri;

  useEffect(() => {
    if (!meta.isImage || !isE2ee || effectiveLocalUri || !attachmentUrl) return;
    let active = true;
    void ensureAttachmentLocalFile({
      attachment,
      e2eeMedia,
    })
      .then((res) => {
        if (active && res.fileUri) {
          setCachedLocalUri(res.fileUri);
        }
      })
      .catch(() => {
        // User can retry via tap/open
      });
    return () => {
      active = false;
    };
  }, [attachment, attachmentUrl, e2eeMedia, effectiveLocalUri, isE2ee, meta.isImage]);
  const isSaved = Boolean(effectiveLocalUri || isDownloaded);
  const progressValue =
    typeof downloadProgress === 'number'
      ? Math.min(100, Math.max(0, Math.round(downloadProgress)))
      : null;

  if (meta.isImage && (isLocal || attachmentUrl)) {
    return (
      <ImageAttachmentCard
        attachment={attachment}
        e2eeMedia={e2eeMedia}
        displayFileName={displayFileName}
        displayBytes={displayBytes}
        effectiveLocalUri={effectiveLocalUri}
        attachmentUrl={attachmentUrl}
        isLocal={isLocal}
        isE2ee={isE2ee}
        isSaved={isSaved}
        isDownloading={isDownloading}
        progressValue={progressValue}
        meta={meta}
        cardWidth={cardWidth}
        palette={palette}
        theme={theme}
        authToken={authToken}
        onCachedUri={setCachedLocalUri}
        onInvalidateCache={() => setCachedLocalUri(null)}
        onOpenAttachment={onOpenAttachment}
        onPressImage={onPressImage}
        onLongPress={onLongPress}
      />
    );
  }

  if (meta.isVideo && (isLocal || attachmentUrl)) {
    return (
      <VideoAttachmentCard
        attachment={attachment}
        e2eeMedia={e2eeMedia}
        displayFileName={displayFileName}
        displayBytes={displayBytes}
        effectiveLocalUri={effectiveLocalUri}
        isE2ee={isE2ee}
        isSaved={isSaved}
        isDownloading={isDownloading}
        progressValue={progressValue}
        meta={meta}
        cardWidth={cardWidth}
        palette={palette}
        theme={theme}
        onOpenAttachment={onOpenAttachment}
        onLongPress={onLongPress}
      />
    );
  }

  if (meta.isAudio && (isLocal || attachmentUrl)) {
    return (
      <AudioAttachmentCard
        attachment={attachment}
        e2eeMedia={e2eeMedia}
        displayFileName={displayFileName}
        displayBytes={displayBytes}
        effectiveLocalUri={effectiveLocalUri}
        attachmentUrl={attachmentUrl}
        isE2ee={isE2ee}
        isSaved={isSaved}
        isDownloading={isDownloading}
        progressValue={progressValue}
        meta={meta}
        cardWidth={cardWidth}
        palette={palette}
        isDark={isDark}
        theme={theme}
        authToken={authToken}
        onCachedUri={setCachedLocalUri}
        onOpenAttachment={onOpenAttachment}
        onLongPress={onLongPress}
      />
    );
  }

  return (
    <DocumentAttachmentCard
      attachment={attachment}
      e2eeMedia={e2eeMedia}
      displayFileName={displayFileName}
      displayBytes={displayBytes}
      isE2ee={isE2ee}
      isSaved={isSaved}
      isDownloading={isDownloading}
      progressValue={progressValue}
      meta={meta}
      cardWidth={cardWidth}
      palette={palette}
      isDark={isDark}
      theme={theme}
      onOpenAttachment={onOpenAttachment}
      onLongPress={onLongPress}
    />
  );
}

function ImageAttachmentCard({
  attachment,
  e2eeMedia,
  displayFileName,
  displayBytes,
  effectiveLocalUri,
  attachmentUrl,
  isLocal,
  isE2ee,
  isSaved,
  isDownloading,
  progressValue,
  meta,
  cardWidth,
  palette,
  theme,
  authToken,
  onCachedUri,
  onInvalidateCache,
  onOpenAttachment,
  onPressImage,
  onLongPress,
}: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  displayFileName: string;
  displayBytes: number;
  effectiveLocalUri: string | null;
  attachmentUrl: string | null;
  isLocal: boolean;
  isE2ee: boolean;
  isSaved: boolean;
  isDownloading: boolean;
  progressValue: number | null;
  meta: AttachmentVisualMeta;
  cardWidth: number;
  palette: SurfacePalette;
  theme: ChatThemeColors;
  authToken: string | null;
  onCachedUri: (uri: string) => void;
  onInvalidateCache: () => void;
  onOpenAttachment: AttachmentCardProps['onOpenAttachment'];
  onPressImage?: AttachmentCardProps['onPressImage'];
  onLongPress?: () => void;
}) {
  const mediaHeight = Math.round(cardWidth * 0.72);
  const sourceMode = resolveImagePreviewSourceMode({
    rawUrl: isLocal ? attachment.url : null,
    resolvedUrl: attachmentUrl,
    hasE2eeMedia: Boolean(e2eeMedia),
    preloadedLocalUri: effectiveLocalUri,
  });
  const subLabel = isDownloading
    ? progressValue !== null
      ? `Downloading ${progressValue}%`
      : 'Preparing...'
    : `${meta.extLabel} · ${formatAttachmentBytes(displayBytes)}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${displayFileName}, ${meta.typeLabel}`}
      disabled={isDownloading}
      onPress={() =>
        onPressImage
          ? onPressImage(attachment, e2eeMedia, effectiveLocalUri)
          : onOpenAttachment(attachment, e2eeMedia)
      }
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.mediaCard,
        {
          width: cardWidth,
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
          opacity: pressed ? 0.88 : 1,
        },
      ]}>
      <View style={[styles.mediaFrame, { width: '100%', height: mediaHeight }]}>
        {sourceMode === 'local' ? (
          <Image
            source={{ uri: attachment.url }}
            style={styles.mediaFill}
            contentFit="cover"
          />
        ) : sourceMode === 'e2ee' && e2eeMedia ? (
          <EncryptedAttachmentImage
            attachmentId={attachment.id}
            url={attachmentUrl ?? ''}
            media={e2eeMedia}
            preloadedLocalUri={effectiveLocalUri}
            style={styles.mediaFill}
            onCached={onCachedUri}
            onInvalidateCache={onInvalidateCache}
            onLongPress={onLongPress}
          />
        ) : sourceMode === 'cached' && effectiveLocalUri ? (
          <Image
            source={{ uri: effectiveLocalUri }}
            style={styles.mediaFill}
            contentFit="cover"
          />
        ) : sourceMode === 'remote' && attachmentUrl ? (
          <ManagedRemoteImage
            cacheKey={`chat-attachment:${attachment.id}`}
            url={attachmentUrl}
            scope="chat"
            headers={authToken ? { Authorization: `Bearer ${authToken}` } : undefined}
            style={styles.mediaFill}
            contentFit="cover"
          />
        ) : null}

        <View style={styles.mediaTopRow} pointerEvents="none">
          <View style={styles.frostedPill}>
            {isE2ee ? <Lock size={10} color="#FFFFFF" strokeWidth={2.2} /> : null}
            <Text style={styles.frostedPillText}>{meta.extLabel}</Text>
          </View>
        </View>

        {isDownloading ? (
          <View style={styles.mediaCenterOverlay} pointerEvents="none">
            <View style={styles.centerSpinnerBadge}>
              <ActivityIndicator size="small" color={Brand.colors.primary} />
              {progressValue !== null ? (
                <Text style={styles.centerSpinnerText}>{progressValue}%</Text>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      <View style={styles.mediaFooterRow}>
        <View style={styles.fileInfoCol}>
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.mediaTitle, { color: theme.text }]}>
            {displayFileName}
          </Text>
          <Text numberOfLines={1} style={[styles.mediaSub, { color: theme.textSecondary }]}>
            {subLabel}
          </Text>
        </View>
        <ActionStatusButton
          isDownloading={isDownloading}
          isSaved={isSaved}
          palette={palette}
          theme={theme}
          size={28}
        />
      </View>
    </Pressable>
  );
}

function VideoAttachmentCard({
  attachment,
  e2eeMedia,
  displayFileName,
  displayBytes,
  effectiveLocalUri,
  isE2ee,
  isSaved,
  isDownloading,
  progressValue,
  meta,
        cardWidth,
        palette,
        theme,
        onOpenAttachment,
        onLongPress,
      }: {
        attachment: NonNullable<Message['attachment']>;
        e2eeMedia?: Message['e2eeMedia'];
        displayFileName: string;
        displayBytes: number;
        effectiveLocalUri: string | null;
        isE2ee: boolean;
        isSaved: boolean;
        isDownloading: boolean;
        progressValue: number | null;
        meta: AttachmentVisualMeta;
        cardWidth: number;
        palette: SurfacePalette;
        theme: ChatThemeColors;
        onOpenAttachment: AttachmentCardProps['onOpenAttachment'];
        onLongPress?: () => void;
      }) {
  const mediaHeight = Math.round(cardWidth * 0.66);
  const [thumbnail, setThumbnail] = useState<VideoThumbnail | null>(null);
  const [durationSec, setDurationSec] = useState<number | null>(null);

  useEffect(() => {
    if (!effectiveLocalUri || Platform.OS === 'web') return;
    let active = true;
    let player: ReturnType<typeof createVideoPlayer> | null = null;
    let released = false;

    const releasePlayer = () => {
      if (player && !released) {
        released = true;
        try {
          player.release();
        } catch {
          // Ignore native player teardown errors
        }
      }
    };

    try {
      player = createVideoPlayer(effectiveLocalUri);
      const currentPlayer = player;
      const extractMeta = async () => {
        if (!active) {
          releasePlayer();
          return;
        }
        if (Number.isFinite(currentPlayer.duration) && currentPlayer.duration > 0) {
          setDurationSec(currentPlayer.duration);
        }
        try {
          const thumbs = await currentPlayer.generateThumbnailsAsync([0], {
            maxWidth: 480,
          });
          if (active && thumbs[0]) {
            setThumbnail(thumbs[0]);
          }
        } catch {
          // Thumbnail generation can fail on some codecs; fallback card remains visible.
        } finally {
          releasePlayer();
        }
      };

      const timeoutId = setTimeout(() => {
        releasePlayer();
      }, 4500);

      const sub = currentPlayer.addListener('statusChange', ({ status }) => {
        if (status === 'readyToPlay') {
          clearTimeout(timeoutId);
          sub.remove();
          void extractMeta();
        } else if (status === 'error') {
          clearTimeout(timeoutId);
          sub.remove();
          releasePlayer();
        }
      });

      if (currentPlayer.status === 'readyToPlay') {
        clearTimeout(timeoutId);
        sub.remove();
        void extractMeta();
      }

      return () => {
        active = false;
        clearTimeout(timeoutId);
        try {
          sub.remove();
        } catch {
          // Ignore
        }
        releasePlayer();
      };
    } catch {
      releasePlayer();
      return () => {
        active = false;
      };
    }
  }, [effectiveLocalUri]);

  const durationBadge =
    durationSec !== null && durationSec > 0
      ? formatMediaDuration(durationSec, 's')
      : 'VIDEO';
  const subLabel = isDownloading
    ? progressValue !== null
      ? `Downloading ${progressValue}% · ${formatAttachmentBytes(displayBytes)}`
      : `Downloading · ${formatAttachmentBytes(displayBytes)}`
    : `${meta.extLabel} · ${formatAttachmentBytes(displayBytes)}${isSaved ? ' · Saved' : ''}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${displayFileName}, ${meta.typeLabel}`}
      disabled={isDownloading}
      onPress={() => onOpenAttachment(attachment, e2eeMedia)}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.mediaCard,
        {
          width: cardWidth,
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
          opacity: pressed ? 0.88 : 1,
        },
      ]}>
      <View
        style={[
          styles.mediaFrame,
          styles.videoFrameBg,
          { width: '100%', height: mediaHeight },
        ]}>
        {thumbnail ? (
          <Image source={thumbnail} style={styles.mediaFill} contentFit="cover" />
        ) : null}
        <View style={styles.videoScrim} pointerEvents="none" />

        <View style={styles.mediaTopRow} pointerEvents="none">
          <View style={styles.frostedPill}>
            {isE2ee ? <Lock size={10} color="#FFFFFF" strokeWidth={2.2} /> : null}
            <Text style={styles.frostedPillText}>{meta.extLabel}</Text>
          </View>
        </View>

        <View style={styles.mediaCenterOverlay} pointerEvents="none">
          <View style={styles.videoPlayCircle}>
            {isDownloading ? (
              <ActivityIndicator size="small" color={Brand.colors.primary} />
            ) : (
              <Play
                size={22}
                color="#FFFFFF"
                fill="#FFFFFF"
                style={styles.playIconNudge}
              />
            )}
          </View>
        </View>

        <View style={styles.videoBottomBadges} pointerEvents="none">
          <View style={styles.frostedPill}>
            <Text style={styles.frostedPillText}>{durationBadge}</Text>
          </View>
          <View style={styles.frostedPill}>
            <Text style={styles.frostedPillText}>
              {formatAttachmentBytes(displayBytes)}
            </Text>
          </View>
        </View>

        {isDownloading ? (
          <View style={styles.videoProgressTrack}>
            <View
              style={[
                styles.videoProgressFill,
                { width: `${progressValue ?? 25}%` },
              ]}
            />
          </View>
        ) : null}
      </View>

      <View style={styles.mediaFooterRow}>
        <View style={styles.fileInfoCol}>
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[styles.mediaTitle, { color: theme.text }]}>
            {displayFileName}
          </Text>
          <Text numberOfLines={1} style={[styles.mediaSub, { color: theme.textSecondary }]}>
            {subLabel}
          </Text>
        </View>
        <ActionStatusButton
          isDownloading={isDownloading}
          isSaved={isSaved}
          palette={palette}
          theme={theme}
          size={28}
        />
      </View>
    </Pressable>
  );
}

function AudioAttachmentCard({
  attachment,
  e2eeMedia,
  displayFileName,
  displayBytes,
  effectiveLocalUri,
  attachmentUrl,
  isE2ee,
  isSaved,
  isDownloading,
  progressValue,
  meta,
  cardWidth,
  palette,
  isDark,
  theme,
  authToken,
  onCachedUri,
  onOpenAttachment,
  onLongPress,
}: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  displayFileName: string;
  displayBytes: number;
  effectiveLocalUri: string | null;
  attachmentUrl: string | null;
  isE2ee: boolean;
  isSaved: boolean;
  isDownloading: boolean;
  progressValue: number | null;
  meta: AttachmentVisualMeta;
  cardWidth: number;
  palette: SurfacePalette;
  isDark: boolean;
  theme: ChatThemeColors;
  authToken: string | null;
  onCachedUri: (uri: string) => void;
  onOpenAttachment: AttachmentCardProps['onOpenAttachment'];
  onLongPress?: () => void;
}) {
  const [audioSource, setAudioSource] = useState<AudioSource>(null);
  const [preparingAudio, setPreparingAudio] = useState(false);
  const [inlinePct, setInlinePct] = useState<number | null>(null);
  const autoPlayPendingRef = useRef(false);

  const player = useAudioPlayer(audioSource, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    if (!audioSource || !autoPlayPendingRef.current || !status.isLoaded) return;
    autoPlayPendingRef.current = false;
    try {
      player.play();
    } catch {
      // Non-fatal if OS blocks autoplay
    }
  }, [audioSource, player, status.isLoaded]);

  const durationSec = status.duration > 0 ? status.duration : 0;
  const currentSec = status.currentTime > 0 ? status.currentTime : 0;
  const progress =
    durationSec > 0 ? Math.min(1, Math.max(0, currentSec / durationSec)) : 0;

  const handleToggleAudioPlay = async () => {
    if (preparingAudio) return;

    if (status.playing) {
      player.pause();
      return;
    }

    if (audioSource) {
      if (
        status.didJustFinish ||
        (durationSec > 0 && currentSec >= durationSec - 0.1)
      ) {
        await player.seekTo(0);
      }
      player.play();
      return;
    }

    const cached =
      effectiveLocalUri ??
      getCachedAttachmentUriSync(attachment.id, displayFileName, isE2ee);
    if (cached) {
      autoPlayPendingRef.current = true;
      setAudioSource({ uri: cached });
      return;
    }

    if (!isE2ee && attachmentUrl) {
      autoPlayPendingRef.current = true;
      setAudioSource({
        uri: attachmentUrl,
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
      });
      return;
    }

    setPreparingAudio(true);
    setInlinePct(5);
    try {
      const result = await ensureAttachmentLocalFile({
        attachment,
        e2eeMedia,
        onProgress: setInlinePct,
      });
      onCachedUri(result.fileUri);
      autoPlayPendingRef.current = true;
      setAudioSource({ uri: result.fileUri });
    } catch (err) {
      Alert.alert(
        'Audio unavailable',
        err instanceof Error ? err.message : 'Could not load audio attachment.'
      );
    } finally {
      setPreparingAudio(false);
      setInlinePct(null);
    }
  };

  const activeWaveColor = isDark ? Brand.colors.primary : Brand.colors.primaryRing;
  const inactiveWaveColor = isDark
    ? 'rgba(255, 255, 255, 0.22)'
    : 'rgba(39, 58, 72, 0.18)';

  const transferBusy = isDownloading || preparingAudio;
  const activePct = progressValue ?? inlinePct;

  let detailLine = `${meta.extLabel} · ${formatAttachmentBytes(displayBytes)}`;
  if (transferBusy) {
    detailLine =
      activePct !== null ? `Loading ${activePct}%` : 'Preparing audio...';
  } else if (durationSec > 0) {
    detailLine =
      status.playing || currentSec > 0
        ? `${formatMediaDuration(currentSec)} / ${formatMediaDuration(durationSec)}`
        : `${formatMediaDuration(durationSec)} · ${formatAttachmentBytes(displayBytes)}`;
  }

  return (
    <View
      style={[
        styles.docCard,
        {
          width: cardWidth,
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
        },
      ]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          status.playing ? `Pause ${displayFileName}` : `Play ${displayFileName}`
        }
        disabled={preparingAudio}
        onPress={() => void handleToggleAudioPlay()}
        onLongPress={onLongPress}
        style={({ pressed }) => [
          styles.audioPlayBtn,
          { opacity: pressed ? 0.82 : 1 },
        ]}>
        {preparingAudio ? (
          <ActivityIndicator size="small" color={Brand.colors.primaryForegroundDark} />
        ) : status.playing ? (
          <Pause
            size={17}
            color={Brand.colors.primaryForegroundDark}
            fill={Brand.colors.primaryForegroundDark}
          />
        ) : (
          <Play
            size={17}
            color={Brand.colors.primaryForegroundDark}
            fill={Brand.colors.primaryForegroundDark}
            style={styles.playIconNudge}
          />
        )}
      </Pressable>

      <View style={styles.fileInfoCol}>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[styles.docTitle, { color: theme.text }]}>
          {displayFileName}
        </Text>
        <AudioWaveformBar
          seedId={attachment.id}
          progress={progress}
          barCount={20}
          maxHeight={16}
          activeColor={activeWaveColor}
          inactiveColor={inactiveWaveColor}
        />
        <View style={styles.docMetaRow}>
          <Text numberOfLines={1} style={[styles.docSub, { color: theme.textSecondary }]}>
            {detailLine}
          </Text>
          {isE2ee ? (
            <Lock size={10} color={theme.textSecondary} strokeWidth={2} />
          ) : null}
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${displayFileName}`}
        disabled={isDownloading}
        hitSlop={6}
        onPress={() => onOpenAttachment(attachment, e2eeMedia)}>
        <ActionStatusButton
          isDownloading={isDownloading}
          isSaved={isSaved}
          palette={palette}
          theme={theme}
          size={30}
        />
      </Pressable>
    </View>
  );
}

function DocumentAttachmentCard({
  attachment,
  e2eeMedia,
  displayFileName,
  displayBytes,
  isE2ee,
  isSaved,
  isDownloading,
  progressValue,
  meta,
  cardWidth,
  palette,
  isDark,
  theme,
  onOpenAttachment,
  onLongPress,
}: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  displayFileName: string;
  displayBytes: number;
  isE2ee: boolean;
  isSaved: boolean;
  isDownloading: boolean;
  progressValue: number | null;
  meta: AttachmentVisualMeta;
  cardWidth: number;
  palette: SurfacePalette;
  isDark: boolean;
  theme: ChatThemeColors;
  onOpenAttachment: AttachmentCardProps['onOpenAttachment'];
  onLongPress?: () => void;
}) {
  const statusLabel = isDownloading
    ? progressValue !== null
      ? `Downloading ${progressValue}%`
      : 'Downloading...'
    : isSaved
      ? 'Saved'
      : 'Tap to open';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${displayFileName}, ${meta.typeLabel}`}
      disabled={isDownloading}
      onPress={() => onOpenAttachment(attachment, e2eeMedia)}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.docCard,
        {
          width: cardWidth,
          backgroundColor: palette.cardBg,
          borderColor: palette.cardBorder,
          opacity: pressed ? 0.86 : 1,
        },
      ]}>
      <AttachmentTypeBadge meta={meta} isDark={isDark} size={44} />

      <View style={styles.fileInfoCol}>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={[styles.docTitle, { color: theme.text }]}>
          {displayFileName}
        </Text>

        <View style={styles.docMetaRow}>
          <Text numberOfLines={1} style={[styles.docSub, { color: theme.textSecondary }]}>
            {meta.typeLabel} · {formatAttachmentBytes(displayBytes)}
          </Text>
          {isE2ee ? (
            <Lock size={10} color={theme.textSecondary} strokeWidth={2} />
          ) : null}
        </View>

        {isDownloading ? (
          <View style={[styles.docProgressTrack, { backgroundColor: palette.trackBg }]}>
            <View
              style={[
                styles.docProgressFill,
                {
                  width: `${progressValue ?? 30}%`,
                  backgroundColor: isDark ? meta.accentColorDark : meta.accentColor,
                },
              ]}
            />
          </View>
        ) : (
          <Text
            numberOfLines={1}
            style={[
              styles.docStatusText,
              {
                color: isSaved
                  ? isDark
                    ? Brand.colors.primary
                    : Brand.colors.primaryRing
                  : theme.textSecondary,
              },
            ]}>
            {statusLabel}
          </Text>
        )}
      </View>

      <ActionStatusButton
        isDownloading={isDownloading}
        isSaved={isSaved}
        palette={palette}
        theme={theme}
        size={32}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  actionCircle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioPlayBtn: {
    alignItems: 'center',
    backgroundColor: Brand.colors.primary,
    borderRadius: 20,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  centerSpinnerBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(23, 35, 44, 0.80)',
    borderRadius: 14,
    gap: 3,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  centerSpinnerText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  docCard: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  docMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  docProgressFill: {
    borderRadius: 999,
    height: '100%',
  },
  docProgressTrack: {
    borderRadius: 999,
    height: 3,
    marginTop: 2,
    overflow: 'hidden',
    width: '100%',
  },
  docStatusText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  docSub: {
    flexShrink: 1,
    fontSize: 11,
  },
  docTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  fileInfoCol: {
    flex: 1,
    gap: 3,
    minWidth: 0,
  },
  frostedPill: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.68)',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  frostedPillText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  mediaCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  mediaCenterOverlay: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  mediaFill: {
    height: '100%',
    width: '100%',
  },
  mediaFooterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  mediaFrame: {
    overflow: 'hidden',
    position: 'relative',
  },
  mediaSub: {
    fontSize: 10.5,
  },
  mediaTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  mediaTopRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    left: 8,
    position: 'absolute',
    right: 8,
    top: 8,
  },
  playIconNudge: {
    marginLeft: 2,
  },
  typeBadgeBox: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  typeExtTag: {
    borderRadius: 4,
    bottom: -2,
    paddingHorizontal: 4,
    paddingVertical: 1,
    position: 'absolute',
    right: -3,
  },
  typeExtTagText: {
    color: '#FFFFFF',
    fontSize: 8.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  videoBottomBadges: {
    bottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 8,
    position: 'absolute',
    right: 8,
  },
  videoFrameBg: {
    backgroundColor: '#17232C',
  },
  videoPlayCircle: {
    alignItems: 'center',
    backgroundColor: 'rgba(23, 35, 44, 0.76)',
    borderColor: 'rgba(255, 255, 255, 0.34)',
    borderRadius: 25,
    borderWidth: 1.5,
    height: 50,
    justifyContent: 'center',
    width: 50,
  },
  videoProgressFill: {
    backgroundColor: Brand.colors.primary,
    height: '100%',
  },
  videoProgressTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    bottom: 0,
    height: 3,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  videoScrim: {
    backgroundColor: 'rgba(15, 23, 42, 0.22)',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
});
