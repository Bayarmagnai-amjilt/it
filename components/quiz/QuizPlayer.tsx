'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Confetti } from '@/components/Confetti';
import { buttonClass, cn } from '@/components/ui';
import { quizState, startAttempt, submitAnswer, submitQuiz } from '@/features/quizzes/student';
import { fill } from '@/lib/errors';
import type { AnswerResult, AttemptState, AttemptStep, NavItem, Response } from '@/lib/quiz/types';
import { uuid } from '@/lib/uuid';
import { mn } from '@/locales/mn';
import { ExamClock } from './ExamClock';
import { QuestionView } from './QuestionView';
import { Timer } from './Timer';

const PANEL = 'rounded-3xl border-[3px] border-ink-900 bg-white p-6 shadow-brut sm:p-8';
const errorText = (code: string) => (mn.play.errors as Record<string, string>)[code] ?? mn.play.errors.generic;

type Shown = Extract<AttemptState, { ok: true; done: false }>;
type Done = Extract<AttemptStep, { done: true }>;

/**
 * A quiz the student takes at their own pace: one question at a time, with a
 * numbered list beside it to jump to any question and see what is left.
 */
export function QuizPlayer({ assignmentId }: { assignmentId: string }) {
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [step, setStep] = useState<Shown | Done | null>(null);
  const [feedback, setFeedback] = useState<{ result: AnswerResult; response: Response } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const answering = useRef(false);
  // what the student has put together on this question but not sent yet
  const draft = useRef<{ questionId: string; response: Response } | null>(null);

  /** The question asked for, or the next one not answered yet. */
  const load = useCallback(async (id: string, questionId?: string) => {
    draft.current = null;
    const next = await quizState(id, questionId);
    if (!next.ok) {
      setError(errorText(next.error));
      return;
    }
    setFeedback(null);
    setConfirming(false);
    setStep(next);
  }, []);

  /** Leaving a question without pressing "send" still keeps what the student did there. */
  const saveDraft = async () => {
    const d = draft.current;
    draft.current = null;
    if (!d || !attemptId) return;
    await submitAnswer(attemptId, d.questionId, d.response, uuid());
  };

  const go = async (questionId: string) => {
    if (!attemptId || busy) return;
    setBusy(true);
    await saveDraft();
    await load(attemptId, questionId);
    setBusy(false);
  };

  const finish = async () => {
    if (!attemptId || answering.current) return;
    answering.current = true;
    setBusy(true);
    await saveDraft();
    const result = await submitQuiz(attemptId);
    setBusy(false);
    answering.current = false;
    if (!result.ok) setError(errorText(result.error));
    else {
      setConfirming(false);
      setFeedback(null);
      setStep(result as Done);
    }
  };

  const begin = useCallback(async () => {
    setBusy(true);
    setError(null);
    const started = await startAttempt(assignmentId);
    if (!started.ok) setError(errorText(started.error));
    else {
      setAttemptId(started.attempt_id);
      await load(started.attempt_id);
    }
    setBusy(false);
  }, [assignmentId, load]);

  useEffect(() => {
    void begin();
  }, [begin]);

  const answer = async (response: Response) => {
    if (!attemptId || !step || step.done || !step.question || answering.current) return;
    answering.current = true;
    draft.current = null;
    setBusy(true);
    const result = await submitAnswer(attemptId, step.question.id, response, uuid());
    setBusy(false);
    answering.current = false;
    if (!result.ok) {
      // stale: another question is current; time_up: the server closed the quiz
      if (result.error === 'stale' || result.error === 'time_up') await load(attemptId);
      else setError(errorText(result.error ?? 'generic'));
      return;
    }
    // with the answer shown after each question the student reads it first;
    // otherwise the next question comes straight away
    if (result.answer_key) setFeedback({ result, response });
    else await load(attemptId);
  };

  const onDraft = useCallback(
    (r: Response | null) => {
      const id = step && !step.done && step.can_change ? step.question?.id : undefined;
      draft.current = r && id ? { questionId: id, response: r } : null;
    },
    [step],
  );

  if (error) {
    return (
      <div className={cn(PANEL, 'space-y-4 text-center')}>
        <p className="text-2xl font-extrabold text-ink-900">{error}</p>
        <Link href="/s/home" className={buttonClass('primary', 'lg')}>
          {mn.common.home}
        </Link>
      </div>
    );
  }
  if (!step) return <p className="text-center text-2xl font-bold text-slate-600">{mn.common.loading}</p>;

  if (step.done) {
    const perfect = step.max_score > 0 && Number(step.score) >= Number(step.max_score);
    return (
      <div className="space-y-6">
        {perfect ? <Confetti /> : null}
        <div className={cn(PANEL, 'space-y-3 text-center')}>
          {step.time_up ? <p className="text-2xl font-extrabold text-ink-900">{mn.play.timeUp}</p> : null}
          <p className="text-4xl font-extrabold text-ink-900">🎉 {mn.play.done}</p>
          <p className="font-heading text-3xl font-bold text-ink-900">
            {fill(mn.play.scoreLine, { score: Number(step.score), max: Number(step.max_score) })}
          </p>
          <p className="text-xl font-bold text-slate-600">{fill(mn.play.correctLine, { n: step.correct, total: step.total })}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Link href="/s/home" className={buttonClass('primary', 'lg')}>
              {mn.common.home}
            </Link>
            <button
              type="button"
              className={buttonClass('secondary', 'lg')}
              disabled={busy}
              onClick={() => {
                setStep(null);
                void begin();
              }}
            >
              {mn.play.again}
            </button>
          </div>
        </div>
        {step.review?.length ? (
          <section className="space-y-4">
            <h2 className="text-2xl font-extrabold text-ink-900">{mn.play.review}</h2>
            {step.review.map((r) => (
              <div key={r.question.id} className={cn(PANEL, r.correct ? 'bg-mint-100/40' : 'bg-blush-100/40')}>
                <QuestionView question={r.question} reveal={r.question.answer_key ? { key: r.question.answer_key, response: r.response } : null} />
              </div>
            ))}
          </section>
        ) : null}
      </div>
    );
  }

  const q = step.question;
  const left = step.total - step.answered;
  const at = step.nav.findIndex((x) => x.id === q?.id);
  const prev = at > 0 ? step.nav[at - 1] : null;
  const next = at >= 0 && at < step.nav.length - 1 ? step.nav[at + 1] : null;
  return (
    <div className="space-y-5">
      {step.duration_min && typeof step.exam_remaining_ms === 'number' ? (
        <ExamClock
          remainingMs={step.exam_remaining_ms}
          durationMin={step.duration_min}
          // the server closes the quiz at the deadline; ask it a moment later
          onEnd={() => {
            if (attemptId) setTimeout(() => void load(attemptId), 2500);
          }}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold text-ink-900">{step.title}</h1>
        {step.index ? (
          <span className="rounded-xl border-[3px] border-ink-900 bg-white px-4 py-1 font-heading text-xl font-bold text-ink-900">
            {fill(mn.play.question, { n: step.index, total: step.total })}
          </span>
        ) : null}
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="space-y-4">
          <div className={cn(PANEL, 'space-y-5')}>
            {!q ? (
              <div className="space-y-3 text-center">
                <p className="text-3xl font-extrabold text-ink-900">{mn.play.allAnswered}</p>
                <p className="text-lg font-semibold text-slate-600">{mn.play.allAnsweredHint}</p>
              </div>
            ) : feedback ? (
              <>
                <p className={cn('text-3xl font-extrabold text-ink-900')}>
                  {feedback.result.correct ? `🎉 ${mn.live.right}` : `😕 ${mn.live.wrong}`}
                </p>
                {feedback.result.late ? <p className="font-bold text-slate-600">{mn.play.late}</p> : null}
                <QuestionView
                  key={`${q.id}-fb`}
                  question={{ ...q, explanation: feedback.result.explanation ?? null }}
                  reveal={feedback.result.answer_key ? { key: feedback.result.answer_key, response: feedback.response } : null}
                />
                <button type="button" className={buttonClass('primary', 'lg')} onClick={() => attemptId && void load(attemptId)}>
                  {mn.play.next} ▶
                </button>
              </>
            ) : (
              <>
                {q.time_limit && step.remaining_ms !== null ? (
                  <Timer key={q.id} remainingMs={step.remaining_ms} limitSec={q.time_limit} onEnd={() => void answer({ text: '' })} />
                ) : null}
                {step.my_response ? (
                  <p className="rounded-2xl border-2 border-ink-900 bg-mint-100 px-4 py-2 font-bold text-ink-900">
                    {step.can_change ? mn.play.answeredNote : mn.play.lockedNote}
                  </p>
                ) : null}
                <QuestionView
                  key={`${q.id}-${JSON.stringify(step.my_response)}`}
                  question={q}
                  onSubmit={step.can_change ? answer : undefined}
                  onDraft={onDraft}
                  disabled={busy}
                  previous={step.my_response}
                />
              </>
            )}
          </div>
          {q && !feedback ? (
            <div className="flex flex-wrap justify-between gap-3">
              <button type="button" className={buttonClass('secondary', 'md')} disabled={!prev || busy} onClick={() => prev && void go(prev.id)}>
                ◀ {mn.play.prev}
              </button>
              <button type="button" className={buttonClass('secondary', 'md')} disabled={!next || busy} onClick={() => next && void go(next.id)}>
                {mn.play.next} ▶
              </button>
            </div>
          ) : null}
        </div>

        <aside className="space-y-4 rounded-3xl border-[3px] border-ink-900 bg-white p-4 shadow-brut-sm lg:sticky lg:top-4">
          <h2 className="text-lg font-extrabold text-ink-900">{mn.play.navTitle}</h2>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <NavCount label={mn.play.navTotal} value={step.total} className="bg-white" />
            <NavCount label={mn.play.navAnswered} value={step.answered} className="bg-mint-100" />
            <NavCount label={mn.play.navLeft} value={left} className={left ? 'bg-sun-100' : 'bg-white'} />
          </dl>
          <ol className="grid grid-cols-5 gap-2">
            {step.nav.map((item) => (
              <li key={item.id}>
                <NavButton item={item} current={item.id === q?.id} disabled={busy || Boolean(feedback)} onClick={() => void go(item.id)} />
              </li>
            ))}
          </ol>
          {confirming ? (
            <div className="space-y-2 rounded-2xl border-2 border-ink-900 bg-sun-50 p-3">
              <p className="font-bold text-ink-900">{left ? fill(mn.play.finishConfirm, { n: left }) : mn.play.finishConfirmAll}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={buttonClass('primary', 'sm')} disabled={busy} onClick={() => void finish()}>
                  {mn.play.finishYes}
                </button>
                <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setConfirming(false)}>
                  {mn.play.finishNo}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={buttonClass(left ? 'secondary' : 'primary', 'md', 'w-full')}
              disabled={busy || Boolean(feedback)}
              onClick={() => setConfirming(true)}
            >
              🏁 {mn.play.finish}
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}

function NavCount({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div className={cn('rounded-xl border-2 border-ink-900 px-1 py-1.5', className)}>
      <dt className="text-xs font-bold text-slate-600">{label}</dt>
      <dd className="font-heading text-2xl font-bold tabular-nums text-ink-900">{value}</dd>
    </div>
  );
}

function NavButton({ item, current, disabled, onClick }: { item: NavItem; current: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-current={current ? 'step' : undefined}
      aria-label={`${fill(mn.play.navGo, { n: item.n })} · ${item.answered ? mn.play.navAnswered : mn.play.navLeft}`}
      className={cn(
        'press flex h-11 w-full items-center justify-center rounded-xl border-2 border-ink-900 font-heading text-lg font-bold tabular-nums text-ink-900 disabled:cursor-default',
        item.answered ? 'bg-mint-200' : 'bg-white hover:bg-sun-50',
        current && 'ring-4 ring-brand-400 ring-offset-1',
      )}
    >
      {item.n}
    </button>
  );
}
