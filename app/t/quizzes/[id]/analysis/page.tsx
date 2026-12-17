import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Flash } from '@/components/teacher/Flash';
import { Alert, Badge, buttonClass, Card, cn, EmptyState, PageHeader, tableClass, tdClass, thClass, thRightClass } from '@/components/ui';
import { requireTeacher } from '@/lib/auth/teacher';
import { isUuid, LOW_PERCENT } from '@/lib/constants';
import { fill } from '@/lib/errors';
import { resetAttempt } from '@/features/quizzes/actions';
import { formatStamp } from '@/lib/mn/dates';
import type { SearchParams } from '@/lib/params';
import { summarizeClass, type GroupShare } from '@/lib/quiz/analysis';
import { BLOOM_LEVELS, type BloomLevel, type QuizAnalysis } from '@/lib/quiz/types';
import { mn } from '@/locales/mn';

export const metadata: Metadata = { title: mn.quiz.analysisHub };

const low = (pct: number | null) => pct !== null && pct < LOW_PERCENT;

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl border-[3px] border-ink-900 bg-white p-4 shadow-brut-sm">
      <p className="text-sm font-bold text-slate-600">{label}</p>
      <p className="font-heading text-3xl font-bold tabular-nums text-ink-900">{value}</p>
      {note ? <p className="mt-1 text-sm font-semibold text-slate-600">{note}</p> : null}
    </div>
  );
}

/** One labelled bar: the share of points (or students) with the value at its tip. */
function Bar({ label, pct, note }: { label: string; pct: number | null; note?: string }) {
  return (
    <li className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate font-bold text-ink-900">{label}</span>
        {note ? <span className="shrink-0 text-xs font-semibold text-slate-500">{note}</span> : null}
      </div>
      <div className="flex items-center gap-2">
        <span className="h-3 flex-1 rounded-full bg-ink-100">
          <span className={cn('block h-3 rounded-full', low(pct) ? 'bg-blush-400' : 'bg-brand-500')} style={{ width: `${pct ?? 0}%` }} />
        </span>
        <span className={cn('w-12 text-right font-heading font-bold tabular-nums', low(pct) ? 'text-red-700' : 'text-ink-900')}>
          {pct === null ? '—' : `${pct}%`}
        </span>
      </div>
    </li>
  );
}

const levelLabel = (k: string) => {
  const l = k as BloomLevel;
  return `${mn.quiz.levelShort[l]} — ${mn.quiz.levels[l]}`;
};

function Shares({ items, label }: { items: GroupShare[]; label: (key: string) => string }) {
  return (
    <ul className="space-y-3">
      {items.map((g) => (
        <Bar key={g.key} label={label(g.key)} pct={g.pct} note={`${fill(mn.quiz.questionCount, { n: g.questions })} · ${fill(mn.live.points, { n: g.points })}`} />
      ))}
    </ul>
  );
}

export default async function QuizAnalysisPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const sp = await searchParams;
  const now = Date.now();
  const back = `/t/quizzes/${id}/analysis`;
  const { supabase } = await requireTeacher();
  const { data } = await supabase.rpc('quiz_analysis', { p_quiz_id: id });
  const analysis = data as QuizAnalysis | null;
  if (!analysis?.quiz) notFound();

  const { quiz, questions } = analysis;
  const total = Number(quiz.total_points);
  const tagged = questions.some((q) => q.level || q.blueprint_row);
  const levelsUsed = BLOOM_LEVELS.filter((l) => questions.some((q) => q.level === l));

  return (
    <div>
      <PageHeader
        title={fill(mn.quiz.analysisTitle, { title: quiz.title })}
        subtitle={[
          quiz.grade ? fill(mn.quiz.gradeOption, { grade: quiz.grade }) : null,
          fill(mn.quiz.questionCount, { n: questions.length }),
          fill(mn.live.points, { n: total }),
          quiz.duration_min ? fill(mn.quiz.durationLine, { n: quiz.duration_min }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <Link href="/t/quizzes/analysis" className={buttonClass('ghost', 'md')}>
              ← {mn.quiz.analysisHub}
            </Link>
            <a href={`/api/export/quiz-analysis/${id}`} className={buttonClass('primary', 'md')}>
              📥 {mn.quiz.excel}
            </a>
            <Link href={`/t/quizzes/${id}`} className={buttonClass('secondary', 'md')}>
              {mn.quiz.open}
            </Link>
          </>
        }
      />
      <Flash params={sp} />

      {!tagged ? (
        <div className="mb-6">
          <Alert tone="warning">{mn.quiz.noTags}</Alert>
        </div>
      ) : null}

      {analysis.classes.length === 0 ? (
        <EmptyState title={mn.quiz.analysisNone} />
      ) : (
        <>
          {analysis.classes.length > 1 ? (
            <nav className="mb-6 flex flex-wrap gap-2">
              {analysis.classes.map((c) => (
                <a key={c.assignment_id} href={`#a-${c.assignment_id}`} className={buttonClass('secondary', 'sm')}>
                  {c.class_name}
                </a>
              ))}
            </nav>
          ) : null}

          <div className="space-y-10">
            {analysis.classes.map((c) => {
              const sum = summarizeClass(questions, c.students, total);
              const weak = sum.questions.filter((x) => x.weak);
              const shown = sum.students.filter((r) => r.student.status);
              // a student's attempt can be wiped for a retake while the exam is open
              // any exam (not a live game) can be given again; a closed one is opened again for it
              const retakable = c.mode === 'self_paced';
              const closed = retakable && Boolean(c.closes_at) && new Date(c.closes_at ?? 0).getTime() <= now;
              return (
                <section key={c.assignment_id} id={`a-${c.assignment_id}`} className="scroll-mt-6 space-y-6">
                  <div className="flex flex-wrap items-center gap-3 border-b-[3px] border-ink-900 pb-2">
                    <h2 className="text-2xl font-extrabold text-ink-900">{c.class_name}</h2>
                    <Badge tone={c.mode === 'live' ? 'warning' : 'info'}>{mn.quiz.modes[c.mode]}</Badge>
                    {retakable ? <Badge tone={closed ? 'neutral' : 'success'}>{closed ? mn.quiz.examIsClosed : mn.quiz.examIsOpen}</Badge> : null}
                    <span className="text-sm font-semibold text-slate-500">{formatStamp(c.created_at)}</span>
                    <Link href={`/t/quizzes/results/${c.assignment_id}`} className={buttonClass('ghost', 'sm', 'ml-auto')}>
                      {mn.quiz.results} →
                    </Link>
                  </div>

                  {sum.taken === 0 && sum.inProgress === 0 ? (
                    <p className="font-semibold text-slate-600">{mn.quiz.noTakers}</p>
                  ) : (
                    <>
                      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <Stat
                          label={mn.quiz.participated}
                          value={`${sum.taken} / ${sum.enrolled}`}
                          note={sum.inProgress ? `${mn.quiz.inProgress}: ${sum.inProgress}` : undefined}
                        />
                        <Stat
                          label={mn.quiz.averageScore}
                          value={sum.average === null ? '—' : `${sum.average}%`}
                          note={sum.averageScore === null ? undefined : fill(mn.quiz.avgScoreNote, { score: sum.averageScore, max: total })}
                        />
                        <Stat label={mn.quiz.highest} value={sum.highest === null ? '—' : `${sum.highest} / ${total}`} />
                        <Stat label={mn.quiz.lowest} value={sum.lowest === null ? '—' : `${sum.lowest} / ${total}`} />
                      </div>

                      <div className="grid gap-6 xl:grid-cols-3">
                        <Card title={mn.quiz.gradeBands}>
                          <ul className="space-y-3">
                            {sum.bands.map((b) => (
                              <Bar
                                key={b.letter}
                                label={fill(mn.quiz.bandLabel, { letter: b.letter, range: b.range })}
                                pct={sum.taken ? Math.round((b.count / sum.taken) * 100) : null}
                                note={`${b.count}`}
                              />
                            ))}
                          </ul>
                        </Card>
                        <Card title={mn.quiz.byLevel}>
                          {sum.levels.length ? <Shares items={sum.levels} label={levelLabel} /> : <p className="text-sm text-slate-600">—</p>}
                        </Card>
                        <Card title={mn.quiz.byTopic}>
                          {sum.rows.length ? <Shares items={sum.rows} label={(k) => k} /> : <p className="text-sm text-slate-600">—</p>}
                        </Card>
                      </div>

                      <Card title={`⚠️ ${mn.quiz.weakQuestions}`}>
                        {weak.length === 0 ? (
                          <p className="font-semibold text-slate-600">{mn.quiz.weakNone}</p>
                        ) : (
                          <ul className="space-y-3">
                            {weak.map((w) => (
                              <Bar
                                key={w.question.id}
                                label={`${w.question.position}. ${w.question.text || mn.quiz.types[w.question.type]}`}
                                pct={w.pct}
                                note={[w.question.blueprint_row, w.question.level ? mn.quiz.levelShort[w.question.level] : null, `${w.right}/${sum.taken}`]
                                  .filter(Boolean)
                                  .join(' · ')}
                              />
                            ))}
                          </ul>
                        )}
                      </Card>

                      <Card title={mn.quiz.perTask}>
                        <p className="mb-3 text-sm font-semibold text-slate-600">{mn.quiz.perTaskHint}</p>
                        <div className="overflow-x-auto">
                          <table className={tableClass}>
                            <thead>
                              <tr>
                                <th className={thClass}>№</th>
                                <th className={thClass}>{mn.quiz.task}</th>
                                <th className={thClass}>{mn.quiz.blueprintRow}</th>
                                <th className={thClass}>{mn.quiz.level}</th>
                                <th className={thRightClass}>{mn.quiz.pointsMax}</th>
                                <th className={thRightClass}>{mn.quiz.avgPoints}</th>
                                <th className={thRightClass}>{mn.quiz.rightCount}</th>
                                <th className={thRightClass}>{mn.quiz.wrongCount}</th>
                                <th className={thRightClass}>{mn.quiz.blankCount}</th>
                                <th className={thRightClass}>{mn.quiz.correctRate}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {sum.questions.map((x) => (
                                <tr key={x.question.id} className={x.weak ? 'bg-blush-100/50' : undefined}>
                                  <td className={`${tdClass} w-10 tabular-nums text-slate-500`}>{x.question.position}</td>
                                  <td className={`${tdClass} min-w-64 text-ink-900`}>
                                    <span className="font-semibold">{x.question.text || mn.quiz.types[x.question.type]}</span>
                                    <span className="block text-xs font-semibold text-slate-500">{mn.quiz.types[x.question.type]}</span>
                                  </td>
                                  <td className={`${tdClass} whitespace-nowrap`}>{x.question.blueprint_row ?? ''}</td>
                                  <td className={`${tdClass} whitespace-nowrap`}>{x.question.level ? mn.quiz.levelShort[x.question.level] : ''}</td>
                                  <td className={`${tdClass} text-right tabular-nums`}>{Number(x.question.points)}</td>
                                  <td className={`${tdClass} text-right font-bold tabular-nums`}>{x.avgPoints ?? ''}</td>
                                  <td className={`${tdClass} text-right tabular-nums`}>{x.right}</td>
                                  <td className={`${tdClass} text-right tabular-nums`}>{x.wrong}</td>
                                  <td className={`${tdClass} text-right tabular-nums`}>{x.blank}</td>
                                  <td className={cn(tdClass, 'text-right font-bold tabular-nums', x.weak ? 'text-red-700' : 'text-ink-900')}>
                                    {x.pct === null ? '' : `${x.pct}%`}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr className="bg-ink-50 font-bold">
                                <td className={tdClass} />
                                <td className={`${tdClass} text-ink-900`}>{mn.quiz.classAverage}</td>
                                <td className={tdClass} />
                                <td className={tdClass} />
                                <td className={`${tdClass} text-right tabular-nums`}>{total}</td>
                                <td className={`${tdClass} text-right tabular-nums`}>{sum.averageScore ?? ''}</td>
                                <td className={tdClass} />
                                <td className={tdClass} />
                                <td className={tdClass} />
                                <td className={`${tdClass} text-right tabular-nums`}>{sum.average === null ? '' : `${sum.average}%`}</td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </Card>

                      <Card title={mn.quiz.studentTable}>
                        <div className="overflow-x-auto">
                          <table className={tableClass}>
                            <thead>
                              <tr>
                                <th className={thClass}>№</th>
                                <th className={thClass}>{mn.common.name}</th>
                                <th className={thRightClass}>{mn.quiz.score}</th>
                                <th className={thRightClass}>{mn.quiz.percent}</th>
                                <th className={thRightClass}>{mn.quiz.letter}</th>
                                {levelsUsed.map((l) => (
                                  <th key={l} className={thRightClass} title={mn.quiz.levels[l]}>
                                    {mn.quiz.levelShort[l]}
                                  </th>
                                ))}
                                {retakable ? <th className={thClass} /> : null}
                              </tr>
                            </thead>
                            <tbody>
                              {sum.students.map((r, i) => (
                                <tr key={r.student.student_id}>
                                  <td className={`${tdClass} w-10 tabular-nums text-slate-500`}>{i + 1}</td>
                                  <td className={`${tdClass} font-semibold text-ink-900`}>
                                    {r.student.name} {r.student.status === 'in_progress' ? <Badge tone="warning">{mn.quiz.inProgress}</Badge> : null}
                                  </td>
                                  <td className={`${tdClass} text-right tabular-nums`}>
                                    {r.done ? `${r.score} / ${total}` : r.student.status ? '' : <span className="text-slate-400">{mn.quiz.notTaken}</span>}
                                  </td>
                                  <td className={cn(tdClass, 'text-right font-bold tabular-nums', low(r.pct) ? 'text-red-700' : 'text-ink-900')}>
                                    {r.pct === null ? '' : `${r.pct}%`}
                                  </td>
                                  <td className={`${tdClass} text-right font-heading font-bold`}>{r.letter ?? ''}</td>
                                  {levelsUsed.map((l) => {
                                    const v = r.levels[l];
                                    return (
                                      <td key={l} className={cn(tdClass, 'text-right tabular-nums', low(v ?? null) ? 'text-red-700' : 'text-ink-900')}>
                                        {v === undefined || v === null ? '' : `${v}%`}
                                      </td>
                                    );
                                  })}
                                  {retakable ? (
                                    <td className={`${tdClass} text-right`}>
                                      {r.student.attempts > 0 ? (
                                        <form action={resetAttempt}>
                                          <input type="hidden" name="assignment_id" value={c.assignment_id} />
                                          <input type="hidden" name="student_id" value={r.student.student_id} />
                                          <input type="hidden" name="return_to" value={back} />
                                          {closed ? <input type="hidden" name="reopen" value="1" /> : null}
                                          <ConfirmButton
                                            size="sm"
                                            variant="ghost"
                                            message={fill(closed ? mn.quiz.retakeConfirmClosed : mn.quiz.retakeConfirm, { name: r.student.name, class: c.class_name })}
                                          >
                                            🔄 {mn.quiz.retake}
                                          </ConfirmButton>
                                        </form>
                                      ) : null}
                                    </td>
                                  ) : null}
                                </tr>
                              ))}
                            </tbody>
                            {sum.taken ? (
                              <tfoot>
                                <tr className="bg-ink-50 font-bold">
                                  <td className={tdClass} />
                                  <td className={`${tdClass} text-ink-900`}>{mn.quiz.classRow}</td>
                                  <td className={tdClass} />
                                  <td className={`${tdClass} text-right tabular-nums`}>{sum.average === null ? '' : `${sum.average}%`}</td>
                                  <td className={tdClass} />
                                  {levelsUsed.map((l) => {
                                    const v = sum.levels.find((g) => g.key === l)?.pct ?? null;
                                    return (
                                      <td key={l} className={cn(tdClass, 'text-right tabular-nums', low(v) ? 'text-red-700' : 'text-ink-900')}>
                                        {v === null ? '' : `${v}%`}
                                      </td>
                                    );
                                  })}
                                  {retakable ? <td className={tdClass} /> : null}
                                </tr>
                              </tfoot>
                            ) : null}
                          </table>
                        </div>
                      </Card>

                      <Card title={mn.quiz.matrix}>
                        <p className="mb-3 text-sm font-semibold text-slate-600">{mn.quiz.matrixHint}</p>
                        <div className="overflow-x-auto">
                          <table className="border-collapse text-sm">
                            <thead>
                              <tr>
                                <th className={`${thClass} sticky left-0 bg-white`}>{mn.common.name}</th>
                                <th className={thRightClass}>{mn.quiz.pointsMax}</th>
                                <th className={thRightClass}>{mn.quiz.pointsGot}</th>
                                <th className={thRightClass}>{mn.quiz.percent}</th>
                                {sum.questions.map((x) => (
                                  <th
                                    key={x.question.id}
                                    title={[x.question.text, x.question.blueprint_row, x.question.level ? mn.quiz.levels[x.question.level] : null].filter(Boolean).join(' · ')}
                                    className={cn('border-b-2 border-ink-900 px-1.5 py-2 text-center font-heading tabular-nums', x.weak ? 'bg-blush-100 text-red-800' : 'text-ink-900')}
                                  >
                                    {x.question.position}
                                    <span className="block text-[10px] font-semibold text-slate-500">{Number(x.question.points)}</span>
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {shown.map((r) => (
                                <tr key={r.student.student_id}>
                                  <td className={`${tdClass} sticky left-0 whitespace-nowrap bg-white font-semibold text-ink-900`}>{r.student.name}</td>
                                  <td className={`${tdClass} text-right tabular-nums text-slate-600`}>{total}</td>
                                  <td className={`${tdClass} text-right font-bold tabular-nums text-ink-900`}>{r.score ?? ''}</td>
                                  <td className={cn(tdClass, 'text-right font-bold tabular-nums', low(r.pct) ? 'text-red-700' : 'text-ink-900')}>
                                    {r.pct === null ? '' : `${r.pct}%`}
                                  </td>
                                  {sum.questions.map((x) => {
                                    const a = r.student.answers[x.question.id];
                                    return (
                                      <td
                                        key={x.question.id}
                                        className={cn(
                                          'border-b border-ink-100 px-1.5 py-1.5 text-center font-black tabular-nums',
                                          a === true ? 'bg-mint-100 text-ink-900' : a === false ? 'bg-blush-100 text-red-800' : 'text-slate-400',
                                        )}
                                      >
                                        {a === true ? Number(x.question.points) : a === false ? 0 : '·'}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                            <tfoot>
                              <tr>
                                <td className={`${tdClass} sticky left-0 bg-ink-50 font-bold text-ink-900`}>{mn.quiz.avgPoints}</td>
                                <td className={`${tdClass} bg-ink-50 text-right tabular-nums text-slate-600`}>{total}</td>
                                <td className={`${tdClass} bg-ink-50 text-right font-bold tabular-nums text-ink-900`}>{sum.averageScore ?? ''}</td>
                                <td className={`${tdClass} bg-ink-50 text-right font-bold tabular-nums text-ink-900`}>{sum.average === null ? '' : `${sum.average}%`}</td>
                                {sum.questions.map((x) => (
                                  <td key={x.question.id} className="bg-ink-50 px-1.5 py-1.5 text-center text-xs font-bold tabular-nums text-ink-900">
                                    {x.avgPoints ?? ''}
                                  </td>
                                ))}
                              </tr>
                              <tr>
                                <td className={`${tdClass} sticky left-0 bg-ink-50 font-bold text-ink-900`}>{mn.quiz.rightOf}</td>
                                <td className={`${tdClass} bg-ink-50`} colSpan={3} />
                                {sum.questions.map((x) => (
                                  <td key={x.question.id} className="bg-ink-50 px-1.5 py-1.5 text-center text-xs font-bold tabular-nums text-ink-900">
                                    {`${x.right}/${sum.taken}`}
                                  </td>
                                ))}
                              </tr>
                              <tr>
                                <td className={`${tdClass} sticky left-0 bg-ink-50 font-bold text-ink-900`}>{mn.quiz.correctRate}</td>
                                <td className={`${tdClass} bg-ink-50`} colSpan={3} />
                                {sum.questions.map((x) => (
                                  <td
                                    key={x.question.id}
                                    className={cn('bg-ink-50 px-1.5 py-1.5 text-center text-xs font-bold tabular-nums', x.weak ? 'text-red-700' : 'text-ink-900')}
                                  >
                                    {x.pct === null ? '' : `${x.pct}%`}
                                  </td>
                                ))}
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </Card>
                    </>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
