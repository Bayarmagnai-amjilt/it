import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ConfirmButton } from '@/components/ConfirmButton';
import { LessonItemView } from '@/components/lessons/LessonItemView';
import { LessonUploader } from '@/components/lessons/LessonUploader';
import { Flash } from '@/components/teacher/Flash';
import { Badge, Button, buttonClass, Card, Field, fieldClass, Input, PageHeader, Select } from '@/components/ui';
import {
  addLessonLink,
  addLessonText,
  archiveLesson,
  deleteLessonItem,
  moveLessonItem,
  setLessonClass,
  updateLesson,
} from '@/features/lessons/actions';
import { requireTeacher } from '@/lib/auth/teacher';
import { isUuid } from '@/lib/constants';
import { fill } from '@/lib/errors';
import type { LessonDetail } from '@/lib/lessons';
import type { SearchParams } from '@/lib/params';
import { mn } from '@/locales/mn';

export const metadata: Metadata = { title: mn.nav.lessons };

const SMALL = 'press flex h-9 w-9 items-center justify-center rounded-lg border-2 border-ink-900 bg-white text-sm font-bold disabled:opacity-30';

export default async function LessonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const { supabase } = await requireTeacher();
  const { data } = await supabase.rpc('interactive_lesson_detail', { p_lesson_id: id });
  const lesson = data as LessonDetail | null;
  if (!lesson) notFound();
  // the lesson's own grade first; the teacher can still open it anywhere
  const classes = [...lesson.classes].sort((a, b) => Number(b.grade === lesson.grade) - Number(a.grade === lesson.grade));

  return (
    <div>
      <PageHeader
        title={lesson.title}
        subtitle={[lesson.grade ? fill(mn.quiz.gradeOption, { grade: lesson.grade }) : null, fill(mn.interactive.itemCount, { n: lesson.items.length }), lesson.description]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <Link href="/t/lessons" className={buttonClass('ghost', 'md')}>
            ← {mn.interactive.back}
          </Link>
        }
      />
      <Flash params={sp} />

      <div className="grid gap-6 xl:grid-cols-[1fr_24rem]">
        <div className="space-y-6">
          <Card title={mn.interactive.itemsTitle}>
            <div id="items" className="scroll-mt-6" />
            {lesson.items.length === 0 ? (
              <p className="font-semibold text-slate-600">{mn.interactive.noItems}</p>
            ) : (
              <ol className="space-y-6">
                {lesson.items.map((item, i) => (
                  <li key={item.id} className="space-y-3 rounded-2xl border-2 border-ink-200 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-heading text-lg font-bold text-slate-500">{i + 1}</span>
                      <Badge tone="info">{mn.interactive.kinds[item.kind]}</Badge>
                      <span className="ml-auto flex items-center gap-1.5">
                        <form action={moveLessonItem}>
                          <input type="hidden" name="lesson_id" value={id} />
                          <input type="hidden" name="item_id" value={item.id} />
                          <input type="hidden" name="step" value="up" />
                          <button type="submit" className={SMALL} disabled={i === 0} aria-label={mn.interactive.moveUp}>
                            ↑
                          </button>
                        </form>
                        <form action={moveLessonItem}>
                          <input type="hidden" name="lesson_id" value={id} />
                          <input type="hidden" name="item_id" value={item.id} />
                          <input type="hidden" name="step" value="down" />
                          <button type="submit" className={SMALL} disabled={i === lesson.items.length - 1} aria-label={mn.interactive.moveDown}>
                            ↓
                          </button>
                        </form>
                        <form action={deleteLessonItem}>
                          <input type="hidden" name="lesson_id" value={id} />
                          <input type="hidden" name="item_id" value={item.id} />
                          <ConfirmButton
                            size="sm"
                            variant="danger"
                            message={fill(mn.interactive.removeItemConfirm, { title: item.title || item.file_name || mn.interactive.kinds[item.kind] })}
                          >
                            {mn.interactive.removeItem}
                          </ConfirmButton>
                        </form>
                      </span>
                    </div>
                    <LessonItemView item={item} />
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card title={`📎 ${mn.interactive.addFiles}`}>
            <LessonUploader lessonId={id} />
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={`🔗 ${mn.interactive.addLink}`}>
              <form action={addLessonLink} className="space-y-3">
                <input type="hidden" name="lesson_id" value={id} />
                <Field label={mn.interactive.linkUrl}>
                  <Input name="url" type="url" required pattern="https://.+" placeholder="https://www.youtube.com/watch?v=…" />
                </Field>
                <Field label={mn.interactive.linkTitle}>
                  <Input name="title" maxLength={200} />
                </Field>
                <Button type="submit" variant="secondary">
                  {mn.interactive.addLinkButton}
                </Button>
              </form>
            </Card>
            <Card title={`✍️ ${mn.interactive.addText}`}>
              <form action={addLessonText} className="space-y-3">
                <input type="hidden" name="lesson_id" value={id} />
                <Field label={mn.interactive.textTitle}>
                  <Input name="title" maxLength={200} />
                </Field>
                <Field label={mn.interactive.textBody}>
                  <textarea name="body" required maxLength={5000} className={fieldClass('h-28 py-2')} />
                </Field>
                <Button type="submit" variant="secondary">
                  {mn.interactive.addTextButton}
                </Button>
              </form>
            </Card>
          </div>
        </div>

        <div className="space-y-6">
          <Card title={`🏫 ${mn.interactive.classesTitle}`}>
            <p className="mb-3 text-sm text-slate-600">{mn.interactive.classesHint}</p>
            <ul className="divide-y-2 divide-dashed divide-ink-100">
              {classes.map((c) => (
                <li key={c.id} className="flex items-center gap-2 py-2">
                  <span className="w-12 font-heading text-xl font-bold text-ink-900">{c.name}</span>
                  <Badge tone={c.opened_at ? 'success' : 'neutral'}>{c.opened_at ? mn.interactive.isOpen : mn.interactive.isClosed}</Badge>
                  <form action={setLessonClass} className="ml-auto">
                    <input type="hidden" name="lesson_id" value={id} />
                    <input type="hidden" name="class_id" value={c.id} />
                    <input type="hidden" name="open" value={c.opened_at ? '0' : '1'} />
                    <Button type="submit" size="sm" variant={c.opened_at ? 'danger' : 'primary'}>
                      {c.opened_at ? mn.interactive.closeForClass : mn.interactive.openForClass}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>

          <Card title={mn.interactive.details}>
            <form action={updateLesson} className="space-y-3">
              <input type="hidden" name="lesson_id" value={id} />
              <Field label={mn.interactive.name}>
                <Input name="title" required maxLength={120} defaultValue={lesson.title} />
              </Field>
              <Field label={mn.interactive.grade}>
                <Select name="grade" defaultValue={lesson.grade ? String(lesson.grade) : ''}>
                  <option value="">{mn.interactive.anyGrade}</option>
                  {[1, 2, 3, 4, 5].map((g) => (
                    <option key={g} value={g}>
                      {fill(mn.quiz.gradeOption, { grade: g })}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={mn.interactive.description}>
                <textarea name="description" maxLength={1000} defaultValue={lesson.description ?? ''} className={fieldClass('h-24 py-2')} />
              </Field>
              <Button type="submit" className="w-full">
                {mn.interactive.save}
              </Button>
            </form>
          </Card>

          <form action={archiveLesson}>
            <input type="hidden" name="lesson_id" value={id} />
            <ConfirmButton variant="danger" size="sm" message={fill(mn.interactive.deleteConfirm, { title: lesson.title })}>
              🗑 {mn.interactive.delete}
            </ConfirmButton>
          </form>
        </div>
      </div>
    </div>
  );
}
