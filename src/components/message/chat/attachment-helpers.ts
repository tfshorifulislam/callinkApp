import type { Message } from '../../../types/chat';

export type AttachmentCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'pdf'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'archive'
  | 'code'
  | 'file';

export type AttachmentVisualMeta = {
  category: AttachmentCategory;
  extLabel: string;
  typeLabel: string;
  accentColor: string;
  accentColorDark: string;
  softBgLight: string;
  softBgDark: string;
  isImage: boolean;
  isVideo: boolean;
  isAudio: boolean;
  isPdf: boolean;
  isArchive: boolean;
};

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'PDF',
  'application/msword': 'DOC',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/vnd.ms-excel': 'XLS',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'application/vnd.ms-powerpoint': 'PPT',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PPTX',
  'application/zip': 'ZIP',
  'application/x-zip-compressed': 'ZIP',
  'application/x-rar-compressed': 'RAR',
  'application/vnd.rar': 'RAR',
  'application/x-7z-compressed': '7Z',
  'application/x-tar': 'TAR',
  'application/gzip': 'GZ',
  'application/vnd.android.package-archive': 'APK',
  'application/json': 'JSON',
  'application/rtf': 'RTF',
  'text/plain': 'TXT',
  'text/csv': 'CSV',
  'text/markdown': 'MD',
  'text/html': 'HTML',
  'audio/mpeg': 'MP3',
  'audio/mp3': 'MP3',
  'audio/mp4': 'M4A',
  'audio/x-m4a': 'M4A',
  'audio/aac': 'AAC',
  'audio/wav': 'WAV',
  'audio/x-wav': 'WAV',
  'audio/ogg': 'OGG',
  'audio/opus': 'OPUS',
  'audio/flac': 'FLAC',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
  'video/webm': 'WEBM',
  'video/x-matroska': 'MKV',
  'video/x-msvideo': 'AVI',
  'image/jpeg': 'JPG',
  'image/jpg': 'JPG',
  'image/png': 'PNG',
  'image/webp': 'WEBP',
  'image/gif': 'GIF',
  'image/heic': 'HEIC',
};

const IMAGE_EXTS = new Set(['JPG', 'JPEG', 'PNG', 'GIF', 'WEBP', 'HEIC', 'HEIF', 'BMP', 'AVIF']);
const VIDEO_EXTS = new Set(['MP4', 'MOV', 'MKV', 'WEBM', 'AVI', '3GP', 'M4V']);
const AUDIO_EXTS = new Set(['MP3', 'M4A', 'AAC', 'WAV', 'OGG', 'OPUS', 'FLAC']);
const SPREADSHEET_EXTS = new Set(['XLS', 'XLSX', 'CSV', 'ODS', 'TSV']);
const PRESENTATION_EXTS = new Set(['PPT', 'PPTX', 'KEY', 'ODP']);
const DOCUMENT_EXTS = new Set(['DOC', 'DOCX', 'ODT', 'RTF', 'TXT', 'MD', 'PAGES']);
const ARCHIVE_EXTS = new Set(['ZIP', 'RAR', '7Z', 'TAR', 'GZ', 'TGZ', 'BZ2']);
const CODE_EXTS = new Set(['JSON', 'XML', 'HTML', 'HTM', 'CSS', 'JS', 'TS', 'TSX', 'JSX', 'PY', 'YAML', 'YML', 'SQL', 'SH']);

export function getAttachmentCardWidth(windowWidth: number): number {
  return Math.min(258, Math.max(194, Math.round(windowWidth * 0.64)));
}

export function formatAttachmentBytes(bytes?: number | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatMediaDuration(
  value: number,
  unit: 's' | 'ms' = 's'
): string {
  const rawSeconds = unit === 'ms' ? value / 1000 : value;
  const totalSeconds =
    Number.isFinite(rawSeconds) && rawSeconds > 0 ? Math.floor(rawSeconds) : 0;
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function isLocalAttachmentUri(url?: string | null): boolean {
  if (!url) return false;
  return /^(file|content|ph|assets-library):\/\//i.test(url);
}

export function sanitizeAttachmentFileName(fileName?: string | null): string {
  const cleaned = (fileName || 'attachment').replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned || 'attachment';
}

export function getFileExtension(
  fileName?: string | null,
  mimeType?: string | null
): string {
  const trimmedName = (fileName || '').trim();
  const baseName = trimmedName.split(/[\\/]/).pop() ?? trimmedName;
  const dotIdx = baseName.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < baseName.length - 1) {
    const ext = baseName.slice(dotIdx + 1).toUpperCase();
    if (/^[A-Z0-9]{1,6}$/.test(ext)) {
      return ext;
    }
  }

  const normalizedMime = (mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalizedMime && MIME_TO_EXT[normalizedMime]) {
    return MIME_TO_EXT[normalizedMime];
  }

  if (normalizedMime.includes('/')) {
    const subtype = normalizedMime.split('/')[1] ?? '';
    const cleanedSubtype = subtype.replace(/^x-/, '').toUpperCase();
    if (/^[A-Z0-9]{1,6}$/.test(cleanedSubtype) && cleanedSubtype !== 'OCTET') {
      return cleanedSubtype;
    }
  }

  return 'FILE';
}

export function classifyAttachment(
  mimeType?: string | null,
  fileName?: string | null
): AttachmentVisualMeta {
  const mime = (mimeType || '').split(';')[0]?.trim().toLowerCase() ?? '';
  const ext = getFileExtension(fileName, mimeType);

  if (mime === 'application/pdf' || ext === 'PDF') {
    return {
      category: 'pdf',
      extLabel: 'PDF',
      typeLabel: 'PDF Document',
      accentColor: '#DC2626',
      accentColorDark: '#F87171',
      softBgLight: '#FEE2E2',
      softBgDark: 'rgba(239, 68, 68, 0.2)',
      isImage: false,
      isVideo: false,
      isAudio: false,
      isPdf: true,
      isArchive: false,
    };
  }

  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) {
    return {
      category: 'image',
      extLabel: ext === 'FILE' ? 'IMG' : ext,
      typeLabel: 'Photo',
      accentColor: '#0D9488',
      accentColorDark: '#2DD4BF',
      softBgLight: '#CCFBF1',
      softBgDark: 'rgba(20, 184, 166, 0.2)',
      isImage: true,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isArchive: false,
    };
  }

  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) {
    return {
      category: 'video',
      extLabel: ext === 'FILE' ? 'VID' : ext,
      typeLabel: 'Video',
      accentColor: '#0284C7',
      accentColorDark: '#38BDF8',
      softBgLight: '#E0F2FE',
      softBgDark: 'rgba(14, 165, 233, 0.2)',
      isImage: false,
      isVideo: true,
      isAudio: false,
      isPdf: false,
      isArchive: false,
    };
  }

  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) {
    return {
      category: 'audio',
      extLabel: ext === 'FILE' ? 'AUDIO' : ext,
      typeLabel: 'Audio',
      accentColor: '#6D830B',
      accentColorDark: '#BFD535',
      softBgLight: '#ECF4C6',
      softBgDark: 'rgba(191, 213, 53, 0.18)',
      isImage: false,
      isVideo: false,
      isAudio: true,
      isPdf: false,
      isArchive: false,
    };
  }

  if (
    SPREADSHEET_EXTS.has(ext) ||
    mime.includes('spreadsheet') ||
    mime.includes('excel') ||
    mime === 'text/csv'
  ) {
    return {
      category: 'spreadsheet',
      extLabel: ext === 'FILE' ? 'XLS' : ext,
      typeLabel: ext === 'CSV' ? 'CSV Table' : 'Spreadsheet',
      accentColor: '#059669',
      accentColorDark: '#34D399',
      softBgLight: '#D1FAE5',
      softBgDark: 'rgba(16, 185, 129, 0.2)',
      isImage: false,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isArchive: false,
    };
  }

  if (
    PRESENTATION_EXTS.has(ext) ||
    mime.includes('presentation') ||
    mime.includes('powerpoint')
  ) {
    return {
      category: 'presentation',
      extLabel: ext === 'FILE' ? 'PPT' : ext,
      typeLabel: 'Presentation',
      accentColor: '#EA580C',
      accentColorDark: '#FB923C',
      softBgLight: '#FFEDD5',
      softBgDark: 'rgba(249, 115, 22, 0.2)',
      isImage: false,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isArchive: false,
    };
  }

  if (
    DOCUMENT_EXTS.has(ext) ||
    mime.includes('wordprocessing') ||
    mime === 'application/msword' ||
    mime === 'application/rtf' ||
    mime === 'text/plain' ||
    mime === 'text/markdown'
  ) {
    const label =
      ext === 'TXT'
        ? 'Text File'
        : ext === 'MD'
          ? 'Markdown'
          : ext === 'RTF'
            ? 'Rich Text'
            : 'Document';
    return {
      category: 'document',
      extLabel: ext === 'FILE' ? 'DOC' : ext,
      typeLabel: label,
      accentColor: '#2563EB',
      accentColorDark: '#60A5FA',
      softBgLight: '#DBEAFE',
      softBgDark: 'rgba(59, 130, 246, 0.2)',
      isImage: false,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isArchive: false,
    };
  }

  if (
    ARCHIVE_EXTS.has(ext) ||
    mime.includes('zip') ||
    mime.includes('compressed') ||
    mime.includes('archive') ||
    mime.includes('tar')
  ) {
    return {
      category: 'archive',
      extLabel: ext === 'FILE' ? 'ZIP' : ext,
      typeLabel: 'Compressed Archive',
      accentColor: '#7C3AED',
      accentColorDark: '#A78BFA',
      softBgLight: '#EDE9FE',
      softBgDark: 'rgba(139, 92, 246, 0.2)',
      isImage: false,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isArchive: true,
    };
  }

  if (
    CODE_EXTS.has(ext) ||
    mime === 'application/json' ||
    mime === 'text/html' ||
    mime === 'text/xml'
  ) {
    return {
      category: 'code',
      extLabel: ext === 'FILE' ? 'CODE' : ext,
      typeLabel: ext === 'JSON' ? 'JSON File' : 'Code File',
      accentColor: '#0891B2',
      accentColorDark: '#22D3EE',
      softBgLight: '#CFFAFE',
      softBgDark: 'rgba(6, 182, 212, 0.2)',
      isImage: false,
      isVideo: false,
      isAudio: false,
      isPdf: false,
      isArchive: false,
    };
  }

  const label =
    ext === 'APK'
      ? 'Android Package'
      : ext === 'FILE'
        ? 'Attachment'
        : `${ext} File`;

  return {
    category: 'file',
    extLabel: ext,
    typeLabel: label,
    accentColor: '#475569',
    accentColorDark: '#94A3B8',
    softBgLight: '#E2E8F0',
    softBgDark: 'rgba(148, 163, 184, 0.2)',
    isImage: false,
    isVideo: false,
    isAudio: false,
    isPdf: false,
    isArchive: false,
  };
}

/**
 * Generates deterministic normalized waveform bar amplitudes [0.24..1.0]
 * for a given attachment or voice message id so audio bubbles render an
 * even, organic speech/track silhouette without layout jitter across re-renders.
 */
export function buildWaveformBars(seed: string, barCount = 24): number[] {
  const safeCount = Math.max(4, Math.min(48, barCount));
  let hash = 2166136261;
  const input = seed || 'qmeet-audio';
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const bars: number[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    hash ^= i + 0x9e3779b9;
    hash = Math.imul(hash, 2246822519);
    const unsigned = hash >>> 0;
    // Slightly emphasize middle bars with a natural envelope.
    const pos = i / Math.max(1, safeCount - 1);
    const envelope = 0.72 + 0.28 * Math.sin(pos * Math.PI);
    const raw = 0.24 + ((unsigned % 100) / 100) * 0.76 * envelope;
    bars.push(Number(Math.min(1, Math.max(0.22, raw)).toFixed(2)));
  }
  return bars;
}

export type ImagePreviewSourceMode =
  | 'local'
  | 'e2ee'
  | 'cached'
  | 'remote'
  | 'none';

/**
 * Selects the safe image source strategy for inline and full-screen previews.
 * E2EE attachments strictly stay on the local/decrypting E2EE path and never
 * fall back to fetching unencrypted remote bytes.
 */
export function resolveImagePreviewSourceMode(input: {
  rawUrl?: string | null;
  resolvedUrl?: string | null;
  hasE2eeMedia: boolean;
  preloadedLocalUri?: string | null;
}): ImagePreviewSourceMode {
  if (isLocalAttachmentUri(input.rawUrl)) {
    return 'local';
  }
  if (input.hasE2eeMedia) {
    return input.resolvedUrl || input.preloadedLocalUri ? 'e2ee' : 'none';
  }
  if (input.preloadedLocalUri) {
    return 'cached';
  }
  if (input.resolvedUrl) {
    return 'remote';
  }
  return 'none';
}

/**
 * Merges a previous message record with an updated copy while preserving
 * already-decrypted E2EE text and media attachment metadata when the incoming
 * update omits plaintext (e.g. captionless image updates or failed re-decrypts).
 */
export function mergeEncryptedMessageRecord(
  prev: Message,
  next: Message
): Message {
  const neitherDeleted = !prev.deletedAt && !next.deletedAt;
  const preserveDecryptedText =
    neitherDeleted &&
    Boolean(prev.content) &&
    Boolean(next.isEncrypted) &&
    (!next.content || Boolean(next.decryptionError));
  const preserveDecryptedMedia =
    neitherDeleted &&
    Boolean(prev.e2eeMedia) &&
    Boolean(next.isEncrypted) &&
    (!next.e2eeMedia || Boolean(next.decryptionError));
  const preserveDecrypted = preserveDecryptedText || preserveDecryptedMedia;

  return {
    ...prev,
    ...next,
    content: preserveDecryptedText ? prev.content : next.content,
    e2eeMedia: preserveDecryptedMedia ? prev.e2eeMedia : next.e2eeMedia,
    attachment:
      preserveDecryptedMedia && prev.attachment
        ? {
            ...(next.attachment ?? prev.attachment),
            fileName: prev.attachment.fileName,
            mimeType: prev.attachment.mimeType,
            byteSize: prev.attachment.byteSize,
          }
        : next.attachment,
    decryptionError: preserveDecrypted ? null : next.decryptionError,
    // A re-fetch predating read-completion carries expiresAt=null; never
    // let it erase an expiry instant already learned from a read
    // response or socket event.
    expiresAt: next.expiresAt ?? prev.expiresAt ?? null,
  };
}
