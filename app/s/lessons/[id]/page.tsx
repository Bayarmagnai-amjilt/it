import type { Metadata } from 'next';
import Link from 'next/link';
import { LessonItemView } from '@/components/lessons/LessonItemView';
import { buttonClass } from '@/components/ui';
import { requireStudent } from '@/lib/auth/student';
import { isUuid } from '@/lib/constants';
import type { StudentLesson } from '@/lib/lessons';
import { createAdminClient } from '@/lib/supabase/admin';
import { mn } from '@/locales/mn';

export const metadata: Metadata = { title: mn.interactive.studentTitle };
export const dynamic = 'force-dynamic';

/** A lesson the teacher opened for this student's class, piece by piece. */
export default async function StudentLessonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const student = await requireStudent();
  const { data } = isUuid(id)
    ? await createAdminClient().rpc('student_interactive_lesson', { p_session_id: student.session_id, p_lesson_id: id })
    : { data: null };
  const lesson = data as StudentLesson | null;

  if (!lesson) {
    return (
      <div className="space-y-4 rounded-3xl border-[3px] border-ink-900 bg-white p-8 text-center shadow-brut">
        <p className="text-2xl font-extrabold text-ink-900">{mn.interactive.notFound}</p>
        <Link href="/s/home" className={buttonClass('primary', 'lg')}>
          {mn.common.home}
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold text-ink-900 sm:text-4xl">📚 {lesson.title}</h1>
        {lesson.description ? <p className="mt-2 whitespace-pre-line text-xl font-semibold text-slate-600">{lesson.description}</p> : null}
      </div>
      {lesson.items.map((item) => (
        <section key={item.id} className="rounded-3xl border-[3px] border-ink-900 bg-white p-5 shadow-brut sm:p-6">
          <LessonItemView item={item} />
        </section>
      ))}
    </div>
  );
}
