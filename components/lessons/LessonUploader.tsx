'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { buttonClass, cn } from '@/components/ui';
import { addLessonFile, startLessonUpload } from '@/features/lessons/actions';
import { formatSize, LESSON_FILE_ACCEPT, LESSON_FILE_MAX_BYTES, LESSON_FILES_BUCKET, lessonFileType } from '@/lib/lessons';
import { createUploadClient } from '@/lib/supabase/browser';
import { mn } from '@/locales/mn';

type Row = { key: string; name: string; size: number; state: 'busy' | 'done' | 'error'; note?: string };

/** Pick one or many files: each goes straight to Storage, then becomes an item of the lesson. */
export function LessonUploader({ lessonId }: { lessonId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const busy = rows.some((r) => r.state === 'busy');

  const set = (key: string, change: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));

  async function upload(file: File, key: string) {
    if (!lessonFileType(file.name)) return set(key, { state: 'error', note: mn.interactive.badType });
    if (file.size > LESSON_FILE_MAX_BYTES) return set(key, { state: 'error', note: mn.interactive.tooBig });
    const start = await startLessonUpload(lessonId, file.name, file.size);
    if (!start.ok) return set(key, { state: 'error', note: start.error });
    const { error } = await createUploadClient()
      .storage.from(LESSON_FILES_BUCKET)
      .uploadToSignedUrl(start.path, start.token, file, { contentType: start.contentType });
    if (error) return set(key, { state: 'error', note: mn.interactive.uploadFailed });
    const added = await addLessonFile(lessonId, { path: start.path, name: file.name, size: file.size });
    set(key, added.ok ? { state: 'done' } : { state: 'error', note: added.error });
  }

  async function pick(files: FileList | null) {
    if (!files?.length) return;
    const list = [...files].map((f, i) => ({ file: f, key: `${Date.now()}-${i}` }));
    setRows((r) => [...list.map(({ file, key }) => ({ key, name: file.name, size: file.size, state: 'busy' as const })), ...r]);
    // one at a time keeps a slow school connection usable
    for (const { file, key } of list) {
      try {
        await upload(file, key);
      } catch {
        set(key, { state: 'error', note: mn.interactive.uploadFailed });
      }
    }
    if (input.current) input.current.value = '';
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <label className={cn(buttonClass('primary', 'lg'), 'cursor-pointer', busy && 'pointer-events-none opacity-60')}>
        📎 {busy ? mn.interactive.uploading : mn.interactive.pickFiles}
        <input ref={input} type="file" multiple accept={LESSON_FILE_ACCEPT} className="sr-only" disabled={busy} onChange={(e) => void pick(e.target.files)} />
      </label>
      <p className="text-sm text-slate-600">{mn.interactive.addFilesHint}</p>
      {rows.length ? (
        <ul className="space-y-1.5 text-sm">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-ink-200 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-semibold text-ink-900">{r.name}</span>
              <span className="text-slate-500">{formatSize(r.size)}</span>
              <span
                className={cn(
                  'font-bold',
                  r.state === 'busy' ? 'text-slate-600' : r.state === 'done' ? 'text-emerald-700' : 'text-red-700',
                )}
              >
                {r.state === 'busy' ? mn.interactive.uploading : r.state === 'done' ? `✓ ${mn.interactive.uploaded}` : `✗ ${r.note ?? mn.interactive.uploadFailed}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
