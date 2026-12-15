import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baseName, formatSize, LESSON_FILE_ACCEPT, lessonFileType, officeViewerUrl, youtubeId } from '../lib/lessons.ts';

test('each kind of lesson file is shown its own way', () => {
  assert.equal(lessonFileType('Хичээл 1.PPTX')?.view, 'office');
  assert.equal(lessonFileType('тайлан.docx')?.mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(lessonFileType('дүн.xlsx')?.view, 'office');
  assert.equal(lessonFileType('ном.pdf')?.view, 'pdf');
  assert.equal(lessonFileType('бичлэг.mp4')?.view, 'video');
  assert.equal(lessonFileType('зураг.JPG')?.view, 'image');
  assert.equal(lessonFileType('тоглоом.sb3')?.view, 'download');
  assert.equal(lessonFileType('virus.exe'), null);
  assert.equal(lessonFileType('noextension'), null);
  assert.ok(LESSON_FILE_ACCEPT.includes('.pptx') && !LESSON_FILE_ACCEPT.includes('.exe'));
});

test('YouTube addresses of every shape give the video id', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?list=x&v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=abc',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
  ]) {
    assert.equal(youtubeId(url), 'dQw4w9WgXcQ', url);
  }
  assert.equal(youtubeId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(youtubeId('http://youtu.be/dQw4w9WgXcQ'), null, 'https only');
});

test('names, sizes and the Office viewer address', () => {
  assert.equal(baseName('Компьютерийн эд анги.pptx'), 'Компьютерийн эд анги');
  assert.equal(formatSize(512), '1 КБ');
  assert.equal(formatSize(5 * 1024 * 1024), '5.0 МБ');
  assert.ok(officeViewerUrl('https://x/a b.pptx').endsWith(encodeURIComponent('https://x/a b.pptx')));
});
