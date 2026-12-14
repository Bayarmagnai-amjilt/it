import { buttonClass } from '@/components/ui';
import { formatSize, lessonFileType, lessonFileUrl, officeViewerUrl, youtubeId, type LessonItem } from '@/lib/lessons';
import { mn } from '@/locales/mn';

const FRAME = 'h-[75vh] w-full rounded-2xl border-[3px] border-ink-900 bg-white';

/** One piece of a lesson, shown in the page where the browser can (both for the teacher and the students). */
export function LessonItemView({ item }: { item: LessonItem }) {
  const title = item.title || item.file_name || mn.interactive.kinds[item.kind];
  return (
    <div className="space-y-3">
      <h3 className="text-xl font-extrabold text-ink-900 sm:text-2xl">{title}</h3>
      <Body item={item} />
    </div>
  );
}

function Body({ item }: { item: LessonItem }) {
  if (item.kind === 'text') {
    return <p className="whitespace-pre-line text-lg font-semibold leading-relaxed text-ink-800">{item.body}</p>;
  }
  if (item.kind === 'youtube' && item.url) {
    const id = youtubeId(item.url);
    return id ? (
      <div className="aspect-video w-full overflow-hidden rounded-2xl border-[3px] border-ink-900 bg-black">
        <iframe
          className="h-full w-full"
          src={`https://www.youtube-nocookie.com/embed/${id}`}
          title={item.title ?? 'YouTube'}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      </div>
    ) : null;
  }
  if (item.kind === 'link' && item.url) {
    return (
      <a href={item.url} target="_blank" rel="noopener noreferrer" className={buttonClass('primary', 'lg')}>
        🔗 {item.url.replace(/^https:\/\//, '').slice(0, 60)}
      </a>
    );
  }
  if (item.kind !== 'file' || !item.file_path) return null;

  const url = lessonFileUrl(item.file_path);
  const view = lessonFileType(item.file_name ?? item.file_path)?.view ?? 'download';
  const download = (
    <a href={url} download={item.file_name ?? undefined} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'md')}>
      ⬇️ {mn.interactive.download}
      {item.size_bytes ? <span className="font-semibold text-slate-500">({formatSize(item.size_bytes)})</span> : null}
    </a>
  );
  switch (view) {
    case 'image':
      return (
        // eslint-disable-next-line @next/next/no-img-element -- a file the teacher uploaded
        <img src={url} alt={item.title ?? ''} className="max-h-[75vh] w-auto max-w-full rounded-2xl border-[3px] border-ink-900 bg-white" />
      );
    case 'video':
      return <video src={url} controls preload="metadata" className="max-h-[75vh] w-full rounded-2xl border-[3px] border-ink-900 bg-black" />;
    case 'audio':
      return <audio src={url} controls preload="metadata" className="w-full" />;
    case 'pdf':
      return (
        <div className="space-y-2">
          <iframe src={url} title={item.title ?? 'PDF'} className={FRAME} />
          <a href={url} target="_blank" rel="noopener noreferrer" className={buttonClass('secondary', 'md')}>
            ↗ {mn.interactive.openNewTab}
          </a>
        </div>
      );
    case 'office':
      return (
        <div className="space-y-2">
          <iframe src={officeViewerUrl(url)} title={item.title ?? 'Office'} className={FRAME} />
          {download}
        </div>
      );
    default:
      return download;
  }
}
