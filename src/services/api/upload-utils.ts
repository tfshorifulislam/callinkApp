import { File } from 'expo-file-system';
import { Platform } from 'react-native';

export async function readLocalFileAsArrayBuffer(uri: string): Promise<ArrayBuffer> {
  if (Platform.OS === 'web') {
    const res = await fetch(uri);
    return await res.arrayBuffer();
  }

  const file = new File(uri);
  return await file.arrayBuffer();
}

export function normalizeImageMimeType(
  mimeType: string | undefined | null,
  fileName: string
): string {
  const clean = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (clean.startsWith('image/')) {
    return clean === 'image/jpg' ? 'image/jpeg' : clean;
  }

  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  if (lowerName.endsWith('.heic') || lowerName.endsWith('.heif')) return 'image/heic';
  return 'image/jpeg';
}

export function normalizeAttachmentMimeType(
  mimeType: string | undefined | null,
  fileName: string
): string {
  const clean = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (
    clean.startsWith('image/') ||
    clean.startsWith('application/') ||
    clean.startsWith('text/') ||
    clean.startsWith('video/') ||
    clean.startsWith('audio/')
  ) {
    return clean;
  }

  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.txt')) return 'text/plain';
  if (lowerName.endsWith('.zip')) return 'application/zip';
  if (lowerName.endsWith('.mp4')) return 'video/mp4';
  if (lowerName.endsWith('.mp3')) return 'audio/mpeg';
  return 'application/octet-stream';
}

export function normalizeVideoMimeType(
  mimeType: string | undefined | null,
  fileName: string
): string {
  const clean = mimeType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (clean.startsWith('video/')) {
    return clean;
  }

  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.webm')) return 'video/webm';
  if (lowerName.endsWith('.mov')) return 'video/quicktime';
  if (lowerName.endsWith('.m4v')) return 'video/x-m4v';
  if (lowerName.endsWith('.3gp')) return 'video/3gpp';
  return 'video/mp4';
}

