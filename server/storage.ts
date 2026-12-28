import crypto from 'crypto';
import { db } from './db.js';

const BLOCKED_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'sh', 'bash', 'zsh', 'ps1', 'psm1', 'msi', 'msp',
  'vbs', 'vbe', 'jse', 'wsf', 'wsh', 'scr', 'pif', 'com', 'cpl', 'hta',
  'js', 'mjs', 'cjs', 'html', 'htm', 'xhtml', 'svg', 'svgz',
  'jar', 'war', 'ear', 'apk', 'aab', 'ipa', 'dmg', 'pkg', 'app', 'deb', 'rpm',
  'php', 'phtml', 'jsp', 'jspx', 'asp', 'aspx', 'cgi', 'pl', 'rb'
]);

const ALLOWED_EXTENSIONS = new Set([
  'pdf', 'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'rtf', 'log',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'avif', 'tif', 'tiff',
  'mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus',
  'mp4', 'webm', 'mov', 'mkv', 'm4v',
  'zip', 'tar', 'gz', 'tgz', '7z', 'rar',
  'ts', 'tsx', 'jsx', 'py', 'css', 'scss', 'sql', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'hpp'
]);

const EXTENSION_MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  yaml: 'text/yaml; charset=utf-8',
  yml: 'text/yaml; charset=utf-8',
  rtf: 'application/rtf',
  log: 'text/plain; charset=utf-8',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  aac: 'audio/aac',
  opus: 'audio/opus',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  zip: 'application/zip',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  '7z': 'application/x-7z-compressed',
  rar: 'application/vnd.rar',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  py: 'text/plain; charset=utf-8',
  css: 'text/plain; charset=utf-8',
  scss: 'text/plain; charset=utf-8',
  sql: 'text/plain; charset=utf-8'
};

export interface ValidatedFileResult {
  safeName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
}

export function sanitizeFileName(rawName: string): string {
  const base = String(rawName || 'file')
    .replace(/[/\\]/g, '_')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/^\.+/, '')
    .trim();
  const safe = base.replace(/[^a-zA-Z0-9._\- ()]/g, '_').slice(0, 180);
  return safe || 'file';
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function hasDangerousMagicBytes(buffer: Buffer): boolean {
  if (buffer.length < 2) return false;
  // Windows PE / DOS executable: 'MZ'
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  // Linux ELF executable: 0x7f 'E' 'L' 'F'
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7f &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4c &&
    buffer[3] === 0x46
  ) {
    return true;
  }
  // Mach-O binary headers
  if (buffer.length >= 4) {
    const magic = buffer.readUInt32BE(0);
    if (
      magic === 0xfeedface ||
      magic === 0xfeedfacf ||
      magic === 0xcefaedfe ||
      magic === 0xcffaedfe ||
      magic === 0xcafebabe
    ) {
      return true;
    }
  }
  // Shell script shebang '#!'
  if (buffer[0] === 0x23 && buffer[1] === 0x21) return true;
  return false;
}

export function validateUploadedFile(input: {
  originalName: string;
  mimeType?: string;
  buffer: Buffer;
  maxBytes: number;
}): ValidatedFileResult {
  const { originalName, buffer, maxBytes } = input;
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > maxBytes) {
    const limitMb = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
    throw new Error(`File exceeds the ${limitMb} MB size limit for this meeting.`);
  }

  const safeName = sanitizeFileName(originalName);
  const parts = safeName.split('.');
  const extension = parts.length > 1 ? parts.pop()!.toLowerCase() : '';

  if (!extension || BLOCKED_EXTENSIONS.has(extension) || !ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error(`File type ".${extension || 'unknown'}" is not permitted for security reasons.`);
  }

  if (hasDangerousMagicBytes(buffer)) {
    throw new Error('Executable or script payloads are not permitted.');
  }

  // Always derive a safe Content-Type (avoid trusting client MIME for active rendering types)
  const mimeType = EXTENSION_MIME_MAP[extension] || 'application/octet-stream';

  return {
    safeName,
    extension,
    mimeType,
    sizeBytes: buffer.length
  };
}

export function buildStorageKey(meetingId: string, safeFileName: string): string {
  const cleanMeeting = meetingId.replace(/[^a-zA-Z0-9_-]/g, '');
  const randomId = crypto.randomUUID();
  return `meetings/${cleanMeeting}/${randomId}-${safeFileName}`;
}

export async function putPrivateObject(input: {
  storageKey: string;
  meetingId: string;
  mimeType: string;
  data: Buffer;
}): Promise<void> {
  await db.saveFileObject(input.storageKey, input.meetingId, input.mimeType, input.data);
}

export async function getPrivateObject(storageKey: string): Promise<{
  mimeType: string;
  sizeBytes: number;
  data: Buffer;
} | null> {
  return db.getFileObject(storageKey);
}

export async function deletePrivateObject(storageKey: string): Promise<void> {
  if (!storageKey) return;
  await db.deleteFileObject(storageKey);
}
