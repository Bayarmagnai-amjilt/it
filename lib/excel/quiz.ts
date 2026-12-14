import type { Cell, Fill, Workbook, Worksheet } from 'exceljs';
import { LOW_PERCENT } from '@/lib/constants';
import { fill } from '@/lib/errors';
import { fitColumns, sheetName } from '@/lib/excel/grades';
import { formatStamp } from '@/lib/mn/dates';
import { summarizeClass, type ClassSummary, type GroupShare } from '@/lib/quiz/analysis';
import type { AnswerKey, BloomLevel, PublicQuestion, QuizAnalysis, Response, TextItem } from '@/lib/quiz/types';
import { mn } from '@/locales/mn';

/** One answer from quiz_answers_export(): the attempt each student is counted by. */
export interface ExportAnswer {
  assignment_id: string;
  student_id: string;
  question_id: string;
  response: Response;
  is_correct: boolean | null;
  points: number | null;
  time_ms: number | null;
}

type ClassData = QuizAnalysis['classes'][number];

const solid = (argb: string): Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const HEADER_FILL = solid('FFF1F5F9');
const RIGHT_FILL = solid('FFD1FAE5');
const WRONG_FILL = solid('FFFECACA');
const BUSY_FILL = solid('FFFEF3C7');
const PERCENT = '0"%"';
const X = mn.quiz.xl;

const levelName = (l: string) => `${mn.quiz.levelShort[l as BloomLevel]} — ${mn.quiz.levels[l as BloomLevel]}`;
const minutes = (from: string | null, to: string | null) =>
  from && to ? Math.round((new Date(to).getTime() - new Date(from).getTime()) / 6000) / 10 : null;

function header(row: { eachCell: (cb: (cell: Cell) => void) => void; font?: unknown }) {
  row.eachCell((cell) => {
    cell.font = { bold: true };
    cell.fill = HEADER_FILL;
    cell.alignment = { vertical: 'middle', wrapText: true };
    cell.border = { bottom: { style: 'thin' } };
  });
}

function title(sheet: Worksheet, text: string, sub: string[]) {
  sheet.addRow([text]).font = { bold: true, size: 14 };
  for (const line of sub) sheet.addRow([line]).font = { color: { argb: 'FF475569' } };
  sheet.addRow([]);
}

/** A percent cell: red when the class did poorly. */
function pctCell(cell: Cell, pct: number | null | undefined) {
  if (pct === null || pct === undefined) return;
  cell.value = pct;
  cell.numFmt = PERCENT;
  if (pct < LOW_PERCENT) cell.fill = WRONG_FILL;
}

const textOf = (list: TextItem[] | undefined, id: string | undefined) => list?.find((t) => t.id === id)?.text ?? '?';

/** What a student answered, as words. */
export function answerText(q: PublicQuestion, r: Response | null | undefined): string {
  if (!r) return '';
  const c = q.content ?? {};
  if ('choice' in r) return textOf(c.options, r.choice);
  if ('choices' in r) return r.choices.map((id) => textOf(c.options, id)).join(', ');
  if ('value' in r) return r.value ? mn.quiz.trueLabel : mn.quiz.falseLabel;
  if ('text' in r) return r.text;
  if ('order' in r) return r.order.map((id) => textOf(c.items, id)).join(' → ');
  if ('pairs' in r) return (c.left ?? []).map((l) => `${l.text} → ${r.pairs[l.id] ? textOf(c.right, r.pairs[l.id]) : '—'}`).join('; ');
  return '';
}

/** The right answer, as words. */
export function keyText(q: PublicQuestion, key: AnswerKey | undefined): string {
  if (!key) return '';
  const c = q.content ?? {};
  switch (q.type) {
    case 'single_choice':
      return textOf(c.options, typeof key.correct === 'string' ? key.correct : undefined);
    case 'multi_choice':
      return (Array.isArray(key.correct) ? key.correct : []).map((id) => textOf(c.options, id)).join(', ');
    case 'true_false':
      return key.correct === true ? mn.quiz.trueLabel : mn.quiz.falseLabel;
    case 'short_answer':
      return (key.accepted ?? []).join(' / ');
    case 'ordering':
      return (key.order ?? []).map((id) => textOf(c.items, id)).join(' → ');
    case 'matching':
      return (c.left ?? []).map((l) => `${l.text} → ${textOf(c.right, key.pairs?.[l.id])}`).join('; ');
    default:
      return '';
  }
}

const statusText = (s: ClassData['students'][number]['status']) =>
  s === 'in_progress' ? mn.quiz.inProgress : s ? X.handedIn : mn.quiz.notTaken;

/**
 * The analysis page as a workbook: a summary of every class, every question
 * with its right answer and the commonest wrong one, and per class the
 * students' scores (with ✓/✗ per question) and what each student answered.
 */
export function buildQuizAnalysisWorkbook(
  workbook: Workbook,
  opts: { analysis: QuizAnalysis; questions: PublicQuestion[]; answers: ExportAnswer[] },
): void {
  const { analysis, answers } = opts;
  const { quiz } = analysis;
  const questions = analysis.questions;
  const full = new Map(opts.questions.map((q) => [q.id, q]));
  const total = Number(quiz.total_points);
  const classes = analysis.classes.map((c) => ({ c, sum: summarizeClass(questions, c.students, total) }));
  // a class given the quiz twice is told apart by when it was opened
  const named = (c: ClassData) =>
    analysis.classes.filter((x) => x.class_name === c.class_name).length > 1 ? `${c.class_name} (${formatStamp(c.created_at)})` : c.class_name;
  const overall = summarizeClass(questions, analysis.classes.flatMap((c) => c.students), total);
  const levels = overall.levels.map((g) => g.key);
  const rows = overall.rows.map((g) => g.key);
  const answerOf = new Map(answers.map((a) => [`${a.assignment_id}:${a.student_id}:${a.question_id}`, a]));
  const subtitle = [
    [quiz.grade ? fill(mn.quiz.gradeOption, { grade: quiz.grade }) : null, fill(mn.quiz.questionCount, { n: questions.length }), fill(mn.live.points, { n: total }), quiz.duration_min ? fill(mn.quiz.durationLine, { n: quiz.duration_min }) : null]
      .filter(Boolean)
      .join(' · '),
    `${X.exportedOn}: ${formatStamp(new Date().toISOString())}`,
  ];

  // ---- 1. summary ---------------------------------------------------------
  const summary = workbook.addWorksheet(sheetName(X.sheetSummary));
  title(summary, quiz.title, subtitle);
  const tableStart = summary.rowCount + 1;
  header(
    summary.addRow([mn.common.class, X.mode, X.opened, X.enrolled, X.taken, mn.quiz.inProgress, mn.quiz.notTaken, X.average, X.highest, X.lowest, ...overall.bands.map((b) => `${b.letter} (${b.range})`)]),
  );
  const classLine = (label: string, mode: string, opened: string, s: ClassSummary) => {
    const row = summary.addRow([label, mode, opened, s.enrolled, s.taken, s.inProgress, s.enrolled - s.taken - s.inProgress, null, s.highest, s.lowest, ...s.bands.map((b) => b.count)]);
    pctCell(row.getCell(8), s.average);
    return row;
  };
  for (const { c, sum } of classes) classLine(c.class_name, mn.quiz.modes[c.mode], formatStamp(c.created_at), sum);
  classLine(X.all, '', '', overall).font = { bold: true };

  const shareTable = (heading: string, keys: string[], label: (k: string) => string, pick: (s: ClassSummary) => GroupShare[]) => {
    if (!keys.length) return;
    summary.addRow([]);
    summary.addRow([heading]).font = { bold: true, size: 12 };
    header(summary.addRow([X.group, ...classes.map(({ c }) => named(c)), X.all]));
    for (const k of keys) {
      const row = summary.addRow([label(k)]);
      [...classes.map(({ sum }) => sum), overall].forEach((s, i) => pctCell(row.getCell(i + 2), pick(s).find((g) => g.key === k)?.pct));
    }
  };
  shareTable(X.byLevel, levels, levelName, (s) => s.levels);
  shareTable(X.byTopic, rows, (k) => k, (s) => s.rows);
  fitColumns(summary, tableStart, 8, 34);

  // ---- 2. questions -------------------------------------------------------
  const qs = workbook.addWorksheet(sheetName(X.sheetQuestions), { views: [{ state: 'frozen', xSplit: 2, ySplit: 5 }] });
  title(qs, quiz.title, subtitle);
  header(
    qs.addRow([
      '№', mn.quiz.questionText, mn.quiz.type, X.row, mn.quiz.level, mn.quiz.points, mn.play.correctAnswer.replace(':', ''),
      ...classes.map(({ c }) => fill(X.rightIn, { class: named(c) })), X.rightAll, X.answered, X.commonWrong,
    ]),
  );
  questions.forEach((q, i) => {
    const pq = full.get(q.id);
    // the commonest wrong answer across all classes, with how many gave it
    const wrong = new Map<string, number>();
    for (const a of answers) {
      if (a.question_id !== q.id || a.is_correct !== false || !pq) continue;
      const t = answerText(pq, a.response) || '—';
      wrong.set(t, (wrong.get(t) ?? 0) + 1);
    }
    const top = [...wrong.entries()].sort((a, b) => b[1] - a[1])[0];
    const all = overall.questions[i];
    const row = qs.addRow([
      q.position, q.text ?? '', mn.quiz.types[q.type], q.blueprint_row ?? '', q.level ? levelName(q.level) : '', Number(q.points),
      pq ? keyText(pq, pq.answer_key) : '',
    ]);
    classes.forEach(({ sum }, k) => pctCell(row.getCell(8 + k), sum.questions[i].pct));
    pctCell(row.getCell(8 + classes.length), all.pct);
    row.getCell(9 + classes.length).value = `${all.right} / ${all.answered}`;
    row.getCell(10 + classes.length).value = top ? `${top[0]} (${top[1]})` : '';
    row.alignment = { vertical: 'top', wrapText: true };
  });
  fitColumns(qs, 5, 6, 30);
  qs.getColumn(2).width = 50;
  qs.getColumn(7).width = 36;
  qs.getColumn(10 + classes.length).width = 36;

  // ---- 3. per class: scores, then answers --------------------------------
  const used = new Set<string>([X.sheetSummary, X.sheetQuestions]);
  const uniqueName = (text: string) => {
    let name = sheetName(text);
    for (let n = 2; used.has(name); n++) name = sheetName(`${text.slice(0, 26)} (${n})`);
    used.add(name);
    return name;
  };

  for (const { c, sum } of classes) {
    const sub = [`${c.class_name} · ${mn.quiz.modes[c.mode]} · ${formatStamp(c.created_at)}`, ...subtitle];

    // scores with ✓ / ✗ per question
    const sc = workbook.addWorksheet(uniqueName(fill(X.sheetScores, { class: c.class_name })), {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 6 }],
    });
    title(sc, quiz.title, sub);
    const head = sc.addRow([
      '№', mn.common.name, X.status, mn.quiz.score, X.maxScore, mn.quiz.percent, mn.quiz.letter, X.started, X.submitted, X.minutes, mn.quiz.attempts,
      ...levels.map((l) => mn.quiz.levelShort[l as BloomLevel]), ...rows,
      ...questions.map((q) => String(q.position)),
    ]);
    header(head);
    const firstQ = 12 + levels.length + rows.length;
    questions.forEach((q, i) => {
      head.getCell(firstQ + i).note = `${q.position}. ${q.text ?? mn.quiz.types[q.type]}`;
    });
    sum.students.forEach((r, n) => {
      const s = r.student;
      const row = sc.addRow([
        n + 1, s.name, statusText(s.status), r.score, s.status ? Number(s.max_score ?? total) : null, null, r.letter ?? '',
        formatStamp(s.started_at), formatStamp(s.submitted_at), minutes(s.started_at, s.submitted_at), s.attempts || null,
      ]);
      pctCell(row.getCell(6), r.pct);
      levels.forEach((l, k) => pctCell(row.getCell(12 + k), r.levels[l as BloomLevel]));
      // a student's share of each topic's points
      rows.forEach((key, k) => {
        if (!r.done) return;
        const topic = questions.filter((q) => q.blueprint_row === key);
        const max = topic.reduce((a, q) => a + Number(q.points), 0);
        const got = topic.reduce((a, q) => a + (s.answers[q.id] === true ? Number(q.points) : 0), 0);
        pctCell(row.getCell(12 + levels.length + k), max ? Math.round((got / max) * 100) : null);
      });
      questions.forEach((q, i) => {
        if (!s.status) return;
        const cell = row.getCell(firstQ + i);
        const v = s.answers[q.id];
        // the points the student got: the question's points when right, 0 when wrong
        cell.value = v === true ? Number(q.points) : v === false ? 0 : '·';
        cell.alignment = { horizontal: 'center' };
        if (v === true) cell.fill = RIGHT_FILL;
        else if (v === false) cell.fill = WRONG_FILL;
      });
      if (s.status === 'in_progress') row.getCell(3).fill = BUSY_FILL;
    });
    const foot = sc.addRow([null, mn.quiz.classRow]);
    foot.font = { bold: true };
    pctCell(foot.getCell(6), sum.average);
    levels.forEach((l, k) => pctCell(foot.getCell(12 + k), sum.levels.find((g) => g.key === l)?.pct));
    rows.forEach((key, k) => pctCell(foot.getCell(12 + levels.length + k), sum.rows.find((g) => g.key === key)?.pct));
    questions.forEach((_, i) => pctCell(foot.getCell(firstQ + i), sum.questions[i].pct));
    sc.addRow([]);
    sc.addRow([null, X.legend]).font = { italic: true, color: { argb: 'FF475569' } };
    fitColumns(sc, 6, 5, 24);
    sc.getColumn(2).width = 24;

    // what each student answered
    const an = workbook.addWorksheet(uniqueName(fill(X.sheetAnswers, { class: c.class_name })), {
      views: [{ state: 'frozen', xSplit: 2, ySplit: 6 }],
    });
    title(an, quiz.title, sub);
    const anHead = an.addRow(['№', mn.common.name, ...questions.map((q) => `${q.position}. ${q.text ?? mn.quiz.types[q.type]}`)]);
    header(anHead);
    anHead.height = 60;
    const keyRow = an.addRow([null, mn.play.correctAnswer.replace(':', ''), ...questions.map((q) => {
      const pq = full.get(q.id);
      return pq ? keyText(pq, pq.answer_key) : '';
    })]);
    keyRow.font = { italic: true };
    keyRow.eachCell((cell) => {
      cell.fill = RIGHT_FILL;
      cell.alignment = { vertical: 'top', wrapText: true };
    });
    sum.students.forEach((r, n) => {
      const s = r.student;
      const row = an.addRow([n + 1, s.name]);
      questions.forEach((q, i) => {
        const a = answerOf.get(`${c.assignment_id}:${s.student_id}:${q.id}`);
        const pq = full.get(q.id);
        if (!a || !pq) return;
        const cell = row.getCell(3 + i);
        cell.value = answerText(pq, a.response) || '—';
        cell.alignment = { vertical: 'top', wrapText: true };
        if (a.is_correct === true) cell.fill = RIGHT_FILL;
        else if (a.is_correct === false) cell.fill = WRONG_FILL;
      });
    });
    an.getColumn(1).width = 5;
    an.getColumn(2).width = 24;
    questions.forEach((_, i) => {
      an.getColumn(3 + i).width = 28;
    });
  }
}
