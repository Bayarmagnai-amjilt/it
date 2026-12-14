import type { Metadata } from 'next';
import Link from 'next/link';
import { Flash } from '@/components/teacher/Flash';
import { Badge, Button, Card, EmptyState, Field, fieldClass, Input, PageHeader, Select } from '@/components/ui';
import { createLesson } from '@/features/lessons/actions';
import { requireTeacher } from '@/lib/auth/teacher';
import { fill } from '@/lib/errors';
import type { LessonListItem } from '@/lib/lessons';
import type { SearchParams } from '@/lib/params';
import { mn } from '@/locales/mn';

export const metadata: Metadata = { title: mn.nav.lessons };

export default async function LessonsPage({ searchParams }: { searchParams: SearchParams }) {
  const { supabase } = await requireTeacher();
  const sp = await searchParams;
  const { data } = await supabase.rpc('my_interactive_lessons');
  const lessons = (data ?? []) as LessonListItem[];

  return (
    <div>
      <PageHeader title={`🖥️ ${mn.interactive.title}`} subtitle={mn.interactive.subtitle} />
      <Flash params={sp} />
      <div className="grid gap-6 xl:grid-cols-[1fr_24rem]">
        <Card title={mn.interactive.myLessons}>
          {lessons.length === 0 ? (
            <EmptyState title={mn.interactive.none} hint={mn.interactive.noneHint} />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {lessons.map((l) => (
                <li key={l.id}>
                  <Link
                    href={`/t/lessons/${l.id}`}
                    className="lift flex h-full flex-col gap-2 rounded-2xl border-[3px] border-ink-900 bg-white p-4 shadow-brut-sm hover:bg-sun-50"
                  >
                    <span className="text-lg font-extrabold text-ink-900">{l.title}</span>
                    {l.description ? <span className="line-clamp-2 text-sm text-slate-600">{l.description}</span> : null}
                    <span className="mt-auto flex flex-wrap gap-2">
                      <Badge tone="info">{fill(mn.interactive.itemCount, { n: l.items })}</Badge>
                      {l.grade ? <Badge>{fill(mn.quiz.gradeOption, { grade: l.grade })}</Badge> : null}
                      {l.open_in.length ? (
                        <Badge tone="success">{fill(mn.interactive.openIn, { classes: l.open_in.join(', ') })}</Badge>
                      ) : (
                        <Badge>{mn.interactive.notOpen}</Badge>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={`+ ${mn.interactive.create}`}>
          <form action={createLesson} className="space-y-3">
            <Field label={mn.interactive.name}>
              <Input name="title" required maxLength={120} placeholder={mn.interactive.namePlaceholder} />
            </Field>
            <Field label={mn.interactive.grade}>
              <Select name="grade" defaultValue="">
                <option value="">{mn.interactive.anyGrade}</option>
                {[1, 2, 3, 4, 5].map((g) => (
                  <option key={g} value={g}>
                    {fill(mn.quiz.gradeOption, { grade: g })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={mn.interactive.description}>
              <textarea name="description" maxLength={1000} className={fieldClass('h-24 py-2')} />
            </Field>
            <Button type="submit" className="w-full">
              {mn.interactive.createButton}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
