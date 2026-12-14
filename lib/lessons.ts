import { SUPABASE_URL } from './supabase/env.ts';

// Interactive lessons: what a lesson holds and how each kind of file is shown.

export const LESSON_FILES_BUCKET = 'lesson-files';
/** Supabase's free plan takes files up to 50 MB. */
export const LESSON_FILE_MAX_BYTES = 50 * 1024 * 1024;

/** How a file is shown: in the page (picture, player, PDF, Office viewer) or as a download. */
export type LessonView = 'image' | 'video' | 'audio' | 'pdf' | 'office' | 'download';

const TYPES: Record<string, { mime: string; view: LessonView }> = {
  png: { mime: 'image/png', view: 'image' },
  jpg: { mime: 'image/jpeg', view: 'image' },
  jpeg: { mime: 'image/jpeg', view: 'image' },
  gif: { mime: 'image/gif', view: 'image' },
  webp: { mime: 'image/webp', view: 'image' },
  mp4: { mime: 'video/mp4', view: 'video' },
  webm: { mime: 'video/webm', view: 'video' },
  mov: { mime: 'video/quicktime', view: 'video' },
  mp3: { mime: 'audio/mpeg', view: 'audio' },
  wav: { mime: 'audio/wav', view: 'audio' },
  m4a: { mime: 'audio/mp4', view: 'audio' },
  ogg: { mime: 'audio/ogg', view: 'audio' },
  pdf: { mime: 'application/pdf', view: 'pdf' },
  doc: { mime: 'application/msword', view: 'office' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', view: 'office' },
  xls: { mime: 'application/vnd.ms-excel', view: 'office' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', view: 'office' },
  ppt: { mime: 'application/vnd.ms-powerpoint', view: 'office' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', view: 'office' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', view: 'download' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', view: 'download' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', view: 'download' },
  txt: { mime: 'text/plain', view: 'download' },
  csv: { mime: 'text/csv', view: 'download' },
  zip: { mime: 'application/zip', view: 'download' },
  // Scratch projects
  sb3: { mime: 'application/octet-stream', view: 'download' },
};

/** The accept="" list for the file picker. */
export const LESSON_FILE_ACCEPT = Object.keys(TYPES).map((ext) => `.${ext}`).join(',');

export function lessonFileType(name: string): { ext: string; mime: string; view: LessonView } | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]{2,5})$/)?.[1] ?? '';
  const type = TYPES[ext];
  return type ? { ext, ...type } : null;
}

/** File name without its extension: the default title of a file. */
export const baseName = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, 200);

export function lessonFileUrl(path: string): string {
  return `${SUPABASE_URL}/storage/v1/object/public/${LESSON_FILES_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** Word, Excel and PowerPoint files are shown with Microsoft's free online viewer. */
export const officeViewerUrl = (url: string) => `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`;

/** The video id of a YouTube address (watch, youtu.be, shorts, embed), or null. */
export function youtubeId(url: string): string | null {
  const m = url.match(/^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

export function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

export interface LessonItem {
  id: string;
  kind: 'file' | 'link' | 'youtube' | 'text';
  title: string | null;
  file_path: string | null;
  file_name: string | null;
  mime: string | null;
  size_bytes: number | null;
  url: string | null;
  body: string | null;
}

export interface LessonListItem {
  id: string;
  title: string;
  description: string | null;
  grade: number | null;
  updated_at: string;
  items: number;
  open_in: string[];
}

export interface LessonDetail {
  id: string;
  title: string;
  description: string | null;
  grade: number | null;
  updated_at: string;
  items: LessonItem[];
  classes: { id: string; name: string; grade: number; opened_at: string | null }[];
}

export interface StudentLessonCard {
  id: string;
  title: string;
  description: string | null;
  items: number;
}

export interface StudentLesson {
  id: string;
  title: string;
  description: string | null;
  items: LessonItem[];
}
