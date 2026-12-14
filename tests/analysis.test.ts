import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareRows, letterFor, summarizeClass } from '../lib/quiz/analysis.ts';
import { emptyQuestion, fromQuestion, toPayload } from '../lib/quiz/draft.ts';
import type { QuizAnalysis } from '../lib/quiz/types.ts';

type Q = QuizAnalysis['questions'][number];
type S = QuizAnalysis['classes'][number]['students'][number];

const q = (id: string, level: Q['level'], row: string | null, points = 1): Q => ({
  id, position: 0, type: 'single_choice', text: id, points, blueprint_row: row, level,
});
const s = (name: string, status: S['status'], score: number | null, answers: Record<string, boolean>): S => ({
  student_id: name, name, attempts: status ? 1 : 0, status, score, max_score: status ? 4 : null,
  started_at: null, submitted_at: null, answers,
});

test('letter grades follow the 90/80/70/60 bands', () => {
  assert.deepEqual([100, 90, 89, 80, 79, 70, 69, 60, 59, 0].map(letterFor), ['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'F', 'F']);
});

test('blueprint rows sort naturally', () => {
  assert.deepEqual(['1.10', '2.1', '1.2', '10'].sort(compareRows), ['1.2', '1.10', '2.1', '10']);
});

test('a class summary counts only handed-in attempts', () => {
  const questions = [q('a', 'remember', '1.1'), q('b', 'remember', '1.2'), q('c', 'apply', '1.2'), q('d', 'analyze', null)];
  const students = [
    s('Бат', 'submitted', 4, { a: true, b: true, c: true, d: true }),
    s('Дорж', 'graded', 1, { a: true, b: false, c: false }),
    s('Сараа', 'in_progress', 2, { a: true, b: true }),
    s('Туяа', null, null, {}),
  ];
  const sum = summarizeClass(questions, students, 4);
  assert.equal(sum.enrolled, 4);
  assert.equal(sum.taken, 2);
  assert.equal(sum.inProgress, 1);
  assert.equal(sum.average, Math.round((100 + 25) / 2));
  assert.equal(sum.averageScore, 2.5);
  assert.equal(sum.highest, 4);
  assert.equal(sum.lowest, 1);
  assert.deepEqual(sum.bands.map((b) => b.count), [1, 0, 0, 0, 1]);
  assert.deepEqual(sum.levels.map((l) => [l.key, l.pct]), [['remember', 75], ['apply', 50], ['analyze', 50]]);
  assert.deepEqual(sum.rows.map((r) => [r.key, r.pct]), [['1.1', 100], ['1.2', 50]]);
  assert.deepEqual(sum.questions.map((x) => [x.question.id, x.pct, x.weak]), [['a', 100, false], ['b', 50, false], ['c', 50, false], ['d', 50, false]]);
  // per question: right, wrong, left blank and the mean points of those who handed in
  assert.deepEqual(sum.questions.map((x) => [x.right, x.wrong, x.blank, x.avgPoints]), [[2, 0, 0, 1], [1, 1, 0, 0.5], [1, 1, 0, 0.5], [1, 0, 1, 0.5]]);
  const dorj = sum.students[1];
  assert.equal(dorj.letter, 'F');
  assert.deepEqual(dorj.levels, { remember: 50, apply: 0, analyze: 0 });
  assert.equal(sum.students[2].pct, null, 'in progress has no percent');
});

test('the draft carries blueprint row and level both ways', () => {
  const draft = { ...emptyQuestion('true_false'), text: 'x', blueprintRow: ' 2.1 ', level: 'apply' as const };
  const payload = toPayload({ title: 't', description: '', grade: 1, durationMin: null, questions: [draft] }, () => true);
  assert.equal(payload.questions[0].blueprint_row, '2.1');
  assert.equal(payload.questions[0].level, 'apply');
  const bad = toPayload({ title: 't', description: '', grade: 1, durationMin: null, questions: [{ ...draft, blueprintRow: '', level: 'nope' as never }] }, () => true);
  assert.equal(bad.questions[0].blueprint_row, null);
  assert.equal(bad.questions[0].level, null);
  const back = fromQuestion({ ...payload.questions[0], id: 'x', position: 1, prompt: { text: 'x' }, answer_key: { correct: true } } as never);
  assert.equal(back.blueprintRow, '2.1');
  assert.equal(back.level, 'apply');
});
