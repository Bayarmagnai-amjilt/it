import { BLOOM_LEVELS, type BloomLevel, type QuizAnalysis } from './types.ts';

type Question = QuizAnalysis['questions'][number];
type Student = QuizAnalysis['classes'][number]['students'][number];

/** Letter grade bands the school uses: lowest percent for each letter. */
export const GRADE_BANDS = [
  { letter: 'A', min: 90, range: '90–100' },
  { letter: 'B', min: 80, range: '80–89' },
  { letter: 'C', min: 70, range: '70–79' },
  { letter: 'D', min: 60, range: '60–69' },
  { letter: 'F', min: 0, range: '0–59' },
] as const;
export type Letter = (typeof GRADE_BANDS)[number]['letter'];

/** Questions answered right by fewer than this share of the class need attention. */
export const WEAK_SHARE = 50;

export const percent = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 100) : null);

export function letterFor(pct: number): Letter {
  return (GRADE_BANDS.find((b) => pct >= b.min) ?? GRADE_BANDS[GRADE_BANDS.length - 1]).letter;
}

/** A student whose attempt counts in the class figures: handed in or graded. */
export const finished = (s: Student) => s.status === 'submitted' || s.status === 'graded';

export interface GroupShare {
  key: string;
  questions: number;
  points: number;
  /** share of the possible points the class (or student) earned */
  pct: number | null;
}

/** Points earned out of points possible for one student on a set of questions. */
function earned(s: Student, qs: Question[]) {
  let got = 0;
  let max = 0;
  for (const q of qs) {
    max += Number(q.points);
    if (s.answers[q.id] === true) got += Number(q.points);
  }
  return { got, max };
}

function groupBy(questions: Question[], key: (q: Question) => string | null): Map<string, Question[]> {
  const groups = new Map<string, Question[]>();
  for (const q of questions) {
    const k = key(q);
    if (!k) continue;
    groups.set(k, [...(groups.get(k) ?? []), q]);
  }
  return groups;
}

/** Natural order for blueprint rows: "1.2" before "1.10", "2" before "10". */
export function compareRows(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function shares(groups: Map<string, Question[]>, students: Student[]): GroupShare[] {
  return [...groups.entries()].map(([key, qs]) => {
    let got = 0;
    let max = 0;
    for (const s of students) {
      const e = earned(s, qs);
      got += e.got;
      max += e.max;
    }
    return { key, questions: qs.length, points: qs.reduce((sum, q) => sum + Number(q.points), 0), pct: percent(got, max) };
  });
}

export interface StudentRow {
  student: Student;
  done: boolean;
  score: number | null;
  pct: number | null;
  letter: Letter | null;
  levels: Partial<Record<BloomLevel, number | null>>;
}

export interface ClassSummary {
  enrolled: number;
  taken: number;
  inProgress: number;
  average: number | null;
  /** mean points of the students who handed in (one decimal) */
  averageScore: number | null;
  highest: number | null;
  lowest: number | null;
  bands: { letter: Letter; range: string; count: number }[];
  levels: GroupShare[];
  rows: GroupShare[];
  questions: {
    question: Question;
    right: number;
    wrong: number;
    /** handed in without answering it */
    blank: number;
    answered: number;
    /** mean points the class got on it (two decimals) */
    avgPoints: number | null;
    pct: number | null;
    weak: boolean;
  }[];
  students: StudentRow[];
}

/** Everything the analysis page shows for one class. */
export function summarizeClass(questions: Question[], students: Student[], totalPoints: number): ClassSummary {
  const done = students.filter(finished);
  const levelGroups = groupBy(questions, (q) => q.level);
  const usedLevels = BLOOM_LEVELS.filter((l) => levelGroups.has(l));

  const studentRows: StudentRow[] = students.map((s) => {
    const isDone = finished(s);
    const score = s.status ? Number(s.score ?? 0) : null;
    const pct = isDone ? percent(score ?? 0, Number(s.max_score ?? totalPoints) || totalPoints) : null;
    const levels: StudentRow['levels'] = {};
    if (isDone) {
      for (const l of usedLevels) {
        const e = earned(s, levelGroups.get(l) ?? []);
        levels[l] = percent(e.got, e.max);
      }
    }
    return { student: s, done: isDone, score, pct, letter: pct === null ? null : letterFor(pct), levels };
  });

  const pcts = studentRows.flatMap((r) => (r.pct === null ? [] : [r.pct]));
  const scores = studentRows.flatMap((r) => (r.done && r.score !== null ? [r.score] : []));

  return {
    enrolled: students.length,
    taken: done.length,
    inProgress: students.filter((s) => s.status === 'in_progress').length,
    average: pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
    averageScore: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    highest: scores.length ? Math.max(...scores) : null,
    lowest: scores.length ? Math.min(...scores) : null,
    bands: GRADE_BANDS.map((b) => ({ letter: b.letter, range: b.range, count: studentRows.filter((r) => r.letter === b.letter).length })),
    levels: shares(new Map(usedLevels.map((l) => [l, levelGroups.get(l) ?? []])), done),
    rows: shares(groupBy(questions, (q) => q.blueprint_row), done).sort((a, b) => compareRows(a.key, b.key)),
    questions: questions.map((q) => {
      const right = done.filter((s) => s.answers[q.id] === true).length;
      const wrong = done.filter((s) => s.answers[q.id] === false).length;
      const answered = done.filter((s) => q.id in s.answers).length;
      // a question left blank counts as not right
      const pct = percent(right, done.length);
      const avgPoints = done.length ? Math.round(((right * Number(q.points)) / done.length) * 100) / 100 : null;
      return { question: q, right, wrong, blank: done.length - right - wrong, answered, avgPoints, pct, weak: pct !== null && pct < WEAK_SHARE };
    }),
    students: studentRows,
  };
}
