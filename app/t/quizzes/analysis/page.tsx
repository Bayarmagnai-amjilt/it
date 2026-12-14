import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge, buttonClass, Card, EmptyState, PageHeader } from '@/components/ui';
import { requireTeacher } from '@/lib/auth/teacher';
import { fill } from '@/lib/errors';
import { formatStamp } from '@/lib/mn/dates';
import type { AssignmentRow, QuizListItem } from '@/lib/quiz/types';
import { mn } from '@/locales/mn';

export const metadata: Metadata = { title: mn.quiz.analysisHub };

/** Every quiz that was given to a class, with the classes it went to. */
export default async function AnalysisHubPage() {
  const { supabase } = await requireTeacher();
  const { data } = await supabase.rpc('my_quizzes');
  const { quizzes, assignments } = (data ?? { quizzes: [], assignments: [] }) as {
    quizzes: QuizListItem[];
    assignments: AssignmentRow[];
  };
  // quizzes given to a class first (the list holds the 30 latest assignments)
  const given = quizzes
    .map((q) => ({ quiz: q, assignments: assignments.filter((a) => a.quiz_id === q.id) }))
    .sort((a, b) => Number(b.assignments.length > 0) - Number(a.assignments.length > 0));

  return (
    <div>
      <PageHeader
        title={`📊 ${mn.quiz.analysisHub}`}
        subtitle={mn.quiz.analysisHubSubtitle}
        actions={
          <Link href="/t/quizzes" className={buttonClass('ghost', 'md')}>
            ← {mn.nav.quizzes}
          </Link>
        }
      />
      {given.length === 0 ? (
        <EmptyState title={mn.quiz.analysisHubNone} />
      ) : (
        <Card>
          <ul className="divide-y-2 divide-dashed divide-ink-100">
            {given.map(({ quiz, assignments: list }) => (
              <li key={quiz.id} className="flex flex-wrap items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-extrabold text-ink-900">{quiz.title}</span>
                  <span className="mt-1 flex flex-wrap gap-1.5">
                    {quiz.grade ? <Badge>{fill(mn.quiz.gradeOption, { grade: quiz.grade })}</Badge> : null}
                    <Badge tone="info">{fill(mn.quiz.questionCount, { n: quiz.questions })}</Badge>
                    {list.map((a) => (
                      <Badge key={a.id} tone="success">
                        {a.class_name} · {fill(mn.quiz.playerCount, { n: a.players })}
                      </Badge>
                    ))}
                  </span>
                  {list.length ? <span className="mt-1 block text-xs font-semibold text-slate-500">{formatStamp(list[0].created_at)}</span> : null}
                </span>
                <span className="flex flex-wrap gap-2">
                  <a href={`/api/export/quiz-analysis/${quiz.id}`} className={buttonClass('secondary', 'sm')}>
                    📥 {mn.quiz.excel}
                  </a>
                  <Link href={`/t/quizzes/${quiz.id}/analysis`} className={buttonClass('primary', 'sm')}>
                    📊 {mn.quiz.analysis}
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
