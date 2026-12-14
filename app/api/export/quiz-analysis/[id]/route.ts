import ExcelJS from 'exceljs';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/constants';
import { buildQuizAnalysisWorkbook, type ExportAnswer } from '@/lib/excel/quiz';
import { exportFileName, todayISO } from '@/lib/mn/dates';
import type { QuizAnalysis, QuizDetail } from '@/lib/quiz/types';
import { createClient } from '@/lib/supabase/server';
import { mn } from '@/locales/mn';

export const dynamic = 'force-dynamic';

// /api/export/quiz-analysis/<quiz id>: the analysis page as an Excel workbook
// (summary, questions, and per class the scores and every answer).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: 'bad_request' }, { status: 400 });
  const supabase = await createClient();
  const [{ data: analysisData }, { data: detailData }, { data: answerData }] = await Promise.all([
    supabase.rpc('quiz_analysis', { p_quiz_id: id }),
    supabase.rpc('quiz_detail', { p_quiz_id: id }),
    supabase.rpc('quiz_answers_export', { p_quiz_id: id }),
  ]);
  const analysis = analysisData as QuizAnalysis | null;
  const detail = detailData as QuizDetail | null;
  if (!analysis?.quiz || !detail) return NextResponse.json({ error: 'not_found' }, { status: 404 });

  try {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = mn.app.name;
    workbook.created = new Date();
    buildQuizAnalysisWorkbook(workbook, {
      analysis,
      questions: detail.questions,
      answers: (answerData ?? []) as ExportAnswer[],
    });
    const buffer = await workbook.xlsx.writeBuffer();
    const fileName = exportFileName(analysis.quiz.title, mn.quiz.xl.fileKind);
    return new Response(new Uint8Array(buffer as unknown as ArrayBuffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        // ASCII fallback first, then the real (Mongolian) name for modern browsers
        'Content-Disposition': `attachment; filename="quiz_analysis_${todayISO()}.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'export_failed' }, { status: 500 });
  }
}
