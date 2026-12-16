import type { RoomItem } from '../types';

const FILENAME_KEYWORDS = [
  'report',
  'invoice',
  'receipt',
  'invitation',
  'resume',
  'cv',
  'notes',
  'readme',
  'tracker',
  'bug',
  'project',
  'structure',
  'trip',
  'music',
  'song',
  'audio',
  'lecture',
  'meeting',
];

export function deriveSmartFileTags(originalName: string, mimeType: string, kind: string): string[] {
  const ext = originalName.split('.').pop()?.toLowerCase() || '';
  const lowerName = originalName.toLowerCase();
  const tags: string[] = [];

  if (kind === 'video' || mimeType.startsWith('video/')) {
    tags.push('video');
    if (ext) tags.push(ext);
  } else if (kind === 'audio' || mimeType.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'].includes(ext)) {
    tags.push('audio');
    if (ext) tags.push(ext);
  } else if (ext === 'pdf' || mimeType === 'application/pdf') {
    tags.push('pdf', 'document');
  } else if (['doc', 'docx', 'odt', 'rtf'].includes(ext) || mimeType.includes('wordprocessing') || mimeType.includes('msword')) {
    tags.push('word', ext || 'docx', 'document');
  } else if (['xls', 'xlsx', 'csv', 'ods'].includes(ext) || mimeType.includes('spreadsheet') || mimeType.includes('excel')) {
    tags.push('excel', ext || 'xlsx', 'spreadsheet');
  } else if (['ppt', 'pptx', 'odp'].includes(ext) || mimeType.includes('presentation') || mimeType.includes('powerpoint')) {
    tags.push('ppt', 'slides', 'presentation');
  } else if (['md', 'mdx'].includes(ext) || mimeType === 'text/markdown') {
    tags.push('markdown', 'md', 'docs');
  } else if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) || mimeType.includes('zip')) {
    tags.push('archive', ext || 'zip');
  } else if (['json', 'js', 'ts', 'tsx', 'jsx', 'py', 'html', 'css', 'sql', 'xml', 'yml', 'yaml'].includes(ext)) {
    tags.push('code', ext);
  } else if (ext === 'txt' || ext === 'log' || mimeType.startsWith('text/')) {
    tags.push('text', ext || 'txt');
  } else if (ext) {
    tags.push(ext);
  } else {
    tags.push('file');
  }

  for (const kw of FILENAME_KEYWORDS) {
    if (lowerName.includes(kw) && !tags.includes(kw)) {
      tags.push(kw);
      break;
    }
  }

  return Array.from(new Set(tags)).slice(0, 4);
}

export function getDisplayTags(item: RoomItem): string[] {
  const isGenericOnly =
    item.tags.length === 0 ||
    (item.tags.length === 1 && (item.tags[0] === 'file' || item.tags[0] === 'video'));
  if (!isGenericOnly) return item.tags;
  return deriveSmartFileTags(item.original_name, item.mime_type, item.kind);
}
