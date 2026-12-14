import type { Metadata } from 'next';
import Link from 'next/link';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Flash } from '@/components/teacher/Flash';
import { Badge, Button, buttonClass, Card, EmptyState, PageHeader } from '@/components/ui';
import { assignMissingExams, assignQuiz, closeAssignment, reopenAssignment } from '@/features/quizzes/actions';
import { requireTeacher } from '@/lib/auth/teacher';
import { fill } from '@/lib/errors';
import type { SearchParams } from '@/lib/params';
import type { ClassExamRow, QuizListItem } from '@/lib/quiz/types';
import { mn } from '@/locales/mn';

export const metadata: Metadata = { title: mn.nav.quizzes };

export default async function QuizzesPage({ searchParams }: { searchParams: SearchParams }) {
  const { supabase } = await requireTeacher();
  const sp = await searchParams;
  const { data } = await supabase.rpc('my_quizzes');
  const { quizzes = [], classes = [] } = (data ?? {}) as { quizzes?: QuizListItem[]; classes?: ClassExamRow[] };
  // "start" opens a class's closed exam again when it is the quiz it would get
  const restart = (c: ClassExamRow) => (c.closed && (!c.suggested || c.closed.quiz_id === c.suggested.id) ? c.closed : null);
  // classes with no open exam that have a new quiz of their grade to get
  const missing = classes.filter((c) => !c.exam && c.suggested && !restart(c));
  const missingList = missing.map((c) => `${c.name}: ${c.suggested?.title}`).join('\n');

  return (
    <div>
      <PageHeader
        title={mn.nav.quizzes}
        subtitle={mn.quiz.pageSubtitle}
        actions={
          <>
            <Link href="/t/quizzes/analysis" className={buttonClass('secondary', 'md')}>
              📊 {mn.quiz.analysisHub}
            </Link>
            <Link href="/t/quizzes/new" className={buttonClass('primary', 'md')}>
              + {mn.quiz.newQuiz}
            </Link>
          </>
        }
      />
      <Flash params={sp} />
      <div className="grid gap-6 xl:grid-cols-[1fr_28rem]">
        <Card title={mn.quiz.myQuizzes}>
          {quizzes.length === 0 ? (
            <EmptyState
              title={mn.quiz.noQuizzes}
              hint={mn.quiz.noQuizzesHint}
              action={
                <Link href="/t/quizzes/new" className={buttonClass('primary', 'md')}>
                  + {mn.quiz.newQuiz}
                </Link>
              }
            />
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2">
              {quizzes.map((q) => (
                <li key={q.id}>
                  <Link
                    href={`/t/quizzes/${q.id}`}
                    className="lift flex h-full flex-col gap-2 rounded-2xl border-[3px] border-ink-900 bg-white p-4 shadow-brut-sm hover:bg-sun-50"
                  >
                    <span className="text-lg font-extrabold text-ink-900">{q.title}</span>
                    <span className="mt-auto flex flex-wrap gap-2 text-sm font-semibold text-slate-600">
                      <Badge tone="info">{fill(mn.quiz.questionCount, { n: q.questions })}</Badge>
                      {q.grade ? <Badge>{fill(mn.quiz.gradeOption, { grade: q.grade })}</Badge> : null}
                      {q.open_in?.length ? (
                        <Badge tone="success">{fill(mn.quiz.openIn, { classes: q.open_in.join(', ') })}</Badge>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title={mn.quiz.classExams}>
          <p className="mb-3 text-sm text-slate-600">{mn.quiz.classExamsHint}</p>
          {missing.length > 0 ? (
            <form action={assignMissingExams} className="mb-3">
              <ConfirmButton className="w-full" message={fill(mn.quiz.openMissingConfirm, { list: missingList })}>
                {fill(mn.quiz.openMissing, { n: missing.length })}
              </ConfirmButton>
            </form>
          ) : null}
          <ul className="divide-y-2 divide-dashed divide-ink-100">
            {classes.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <span className="w-12 shrink-0 font-heading text-xl font-bold text-ink-900">{c.name}</span>
                <span className="min-w-0 flex-1">
                  {c.exam ? (
                    <>
                      <span className="block truncate font-bold text-ink-900">{c.exam.quiz_title}</span>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-500">
                        <Badge tone="success">{mn.quiz.examIsOpen}</Badge>
                        {fill(mn.quiz.submittedOf, { n: c.exam.submitted, total: c.students })}
                      </span>
                    </>
                  ) : c.closed ? (
                    <>
                      <span className="block truncate font-bold text-ink-900">{c.closed.quiz_title}</span>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-500">
                        <Badge>{mn.quiz.examIsClosed}</Badge>
                        {fill(mn.quiz.submittedOf, { n: c.closed.submitted, total: c.students })}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="block font-bold text-slate-500">{mn.quiz.noExam}</span>
                      <span className="block truncate text-xs font-semibold text-slate-500">{c.suggested?.title ?? mn.quiz.noSuggested}</span>
                    </>
                  )}
                  {c.live ? (
                    <span className="mt-1 block">
                      <Badge tone="warning">{mn.quiz.liveRunning}</Badge>
                    </span>
                  ) : null}
                </span>
                {c.live ? (
                  <Link href={`/present/live/${c.live.id}`} className={buttonClass('accent', 'sm')}>
                    {mn.quiz.hostScreen}
                  </Link>
                ) : null}
                {c.exam || c.closed ? (
                  <Link href={`/t/quizzes/results/${(c.exam ?? c.closed)?.id}`} className={buttonClass('secondary', 'sm')}>
                    {mn.quiz.results}
                  </Link>
                ) : null}
                {c.exam ? (
                  <form action={closeAssignment}>
                    <input type="hidden" name="assignment_id" value={c.exam.id} />
                    <input type="hidden" name="return_to" value="/t/quizzes" />
                    <ConfirmButton size="sm" variant="danger" message={fill(mn.quiz.stopConfirm, { class: c.name })}>
                      {mn.quiz.stopExam}
                    </ConfirmButton>
                  </form>
                ) : restart(c) ? (
                  <form action={reopenAssignment}>
                    <input type="hidden" name="assignment_id" value={restart(c)?.id} />
                    <input type="hidden" name="return_to" value="/t/quizzes" />
                    <Button type="submit" size="sm">
                      {mn.quiz.startExam}
                    </Button>
                  </form>
                ) : c.suggested ? (
                  <form action={assignQuiz}>
                    <input type="hidden" name="quiz_id" value={c.suggested.id} />
                    <input type="hidden" name="class_id" value={c.id} />
                    <input type="hidden" name="max_attempts" value="1" />
                    <input type="hidden" name="show_correct" value="after_submit" />
                    <input type="hidden" name="return_to" value="/t/quizzes" />
                    <Button type="submit" size="sm">
                      {mn.quiz.startExam}
                    </Button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
