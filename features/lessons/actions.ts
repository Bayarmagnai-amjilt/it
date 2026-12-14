'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isUuid } from '@/lib/constants';
import { errorCode, flashUrl } from '@/lib/flash';
import { baseName, LESSON_FILE_MAX_BYTES, LESSON_FILES_BUCKET, lessonFileType, youtubeId } from '@/lib/lessons';
import { createClient } from '@/lib/supabase/server';
import { mn } from '@/locales/mn';

const text = (fd: FormData, key: string) => String(fd.get(key) ?? '').trim();
const page = (id: string) => `/t/lessons/${id}`;
const gradeOf = (fd: FormData) => {
  const g = Number(text(fd, 'grade'));
  return Number.isInteger(g) && g >= 1 && g <= 5 ? g : null;
};

export async function createLesson(fd: FormData): Promise<void> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('save_interactive_lesson', {
    p_lesson_id: null,
    p_title: text(fd, 'title'),
    p_description: text(fd, 'description'),
    p_grade: gradeOf(fd),
  });
  if (error || !data) redirect(flashUrl('/t/lessons', 'error', errorCode(error)));
  redirect(page(String(data)));
}

export async function updateLesson(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  if (!isUuid(id)) redirect('/t/lessons');
  const supabase = await createClient();
  const { error } = await supabase.rpc('save_interactive_lesson', {
    p_lesson_id: id,
    p_title: text(fd, 'title'),
    p_description: text(fd, 'description'),
    p_grade: gradeOf(fd),
  });
  redirect(flashUrl(page(id), error ? 'error' : 'ok', error ? errorCode(error) : 'saved'));
}

export async function archiveLesson(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  if (!isUuid(id)) redirect('/t/lessons');
  const supabase = await createClient();
  const { error } = await supabase.rpc('archive_interactive_lesson', { p_lesson_id: id });
  if (error) redirect(flashUrl(page(id), 'error', errorCode(error)));
  revalidatePath('/t/lessons');
  redirect(flashUrl('/t/lessons', 'ok', 'ilesson_archived'));
}

/**
 * Step 1 of adding a file: a one-time signed URL the browser uploads the file
 * to, straight into Storage (a file can be far bigger than a request to this
 * server may be). Step 2 is addLessonFile().
 */
export async function startLessonUpload(
  lessonId: string,
  name: string,
  size: number,
): Promise<{ ok: true; path: string; token: string; contentType: string } | { ok: false; error: string }> {
  const type = lessonFileType(String(name ?? ''));
  if (!isUuid(lessonId)) return { ok: false, error: mn.errors.invalid };
  if (!type) return { ok: false, error: mn.interactive.badType };
  if (!(size > 0) || size > LESSON_FILE_MAX_BYTES) return { ok: false, error: mn.interactive.tooBig };
  const supabase = await createClient();
  const [{ data: user }, { data: lesson }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.rpc('interactive_lesson_detail', { p_lesson_id: lessonId }),
  ]);
  if (!user.user || !lesson) return { ok: false, error: mn.errors.not_allowed };
  // a Latin name in the bucket; the real name is kept with the item
  const path = `${user.user.id}/${lessonId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${type.ext}`;
  const { data, error } = await supabase.storage.from(LESSON_FILES_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: mn.interactive.uploadFailed };
  return { ok: true, path: data.path, token: data.token, contentType: type.mime };
}

/** Step 2: the uploaded file becomes an item of the lesson. */
export async function addLessonFile(
  lessonId: string,
  file: { path: string; name: string; size: number },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const type = lessonFileType(String(file?.name ?? ''));
  if (!isUuid(lessonId) || !type || typeof file.path !== 'string') return { ok: false, error: mn.errors.invalid };
  const supabase = await createClient();
  const { error } = await supabase.rpc('add_interactive_lesson_item', {
    p_lesson_id: lessonId,
    p_item: {
      kind: 'file',
      title: baseName(file.name),
      file_path: file.path,
      file_name: file.name.slice(0, 200),
      mime: type.mime,
      size_bytes: Math.round(Number(file.size) || 0),
    },
  });
  if (error) return { ok: false, error: mn.interactive.uploadFailed };
  revalidatePath(page(lessonId));
  return { ok: true };
}

/** A web address; a YouTube address becomes a video in the page. */
export async function addLessonLink(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  if (!isUuid(id)) redirect('/t/lessons');
  const url = text(fd, 'url');
  const supabase = await createClient();
  const { error } = await supabase.rpc('add_interactive_lesson_item', {
    p_lesson_id: id,
    p_item: { kind: youtubeId(url) ? 'youtube' : 'link', title: text(fd, 'title'), url },
  });
  redirect(flashUrl(page(id), error ? 'error' : 'ok', error ? errorCode(error) : 'ilesson_added'));
}

export async function addLessonText(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  if (!isUuid(id)) redirect('/t/lessons');
  const supabase = await createClient();
  const { error } = await supabase.rpc('add_interactive_lesson_item', {
    p_lesson_id: id,
    p_item: { kind: 'text', title: text(fd, 'title'), body: String(fd.get('body') ?? '').trim() },
  });
  redirect(flashUrl(page(id), error ? 'error' : 'ok', error ? errorCode(error) : 'ilesson_added'));
}

export async function deleteLessonItem(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  const itemId = text(fd, 'item_id');
  if (!isUuid(id) || !isUuid(itemId)) redirect('/t/lessons');
  const supabase = await createClient();
  const { data: path, error } = await supabase.rpc('delete_interactive_lesson_item', { p_item_id: itemId });
  if (error) redirect(flashUrl(page(id), 'error', errorCode(error)));
  if (typeof path === 'string' && path) await supabase.storage.from(LESSON_FILES_BUCKET).remove([path]);
  redirect(flashUrl(page(id), 'ok', 'deleted'));
}

export async function moveLessonItem(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  const itemId = text(fd, 'item_id');
  if (!isUuid(id) || !isUuid(itemId)) redirect('/t/lessons');
  const supabase = await createClient();
  const { error } = await supabase.rpc('move_interactive_lesson_item', { p_item_id: itemId, p_step: text(fd, 'step') === 'up' ? -1 : 1 });
  redirect(error ? flashUrl(page(id), 'error', errorCode(error)) : `${page(id)}#items`);
}

/** Opens or closes the lesson for one class. */
export async function setLessonClass(fd: FormData): Promise<void> {
  const id = text(fd, 'lesson_id');
  const classId = text(fd, 'class_id');
  if (!isUuid(id) || !isUuid(classId)) redirect('/t/lessons');
  const open = text(fd, 'open') === '1';
  const supabase = await createClient();
  const { error } = await supabase.rpc('set_interactive_lesson_class', { p_lesson_id: id, p_class_id: classId, p_open: open });
  revalidatePath('/t/lessons');
  redirect(flashUrl(page(id), error ? 'error' : 'ok', error ? errorCode(error) : open ? 'ilesson_opened' : 'ilesson_closed'));
}
