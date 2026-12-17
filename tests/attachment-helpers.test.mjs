import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildWaveformBars,
  classifyAttachment,
  formatAttachmentBytes,
  formatMediaDuration,
  getFileExtension,
  isLocalAttachmentUri,
  sanitizeAttachmentFileName,
} from '../src/components/message/chat/attachment-helpers.ts';

describe('Chat attachment classification and formatting helpers', () => {
  it('classifies PDF, Word, Excel, PowerPoint, ZIP, audio, video, and image files cleanly', () => {
    const pdf = classifyAttachment('application/pdf', 'invoice-2026.pdf');
    assert.equal(pdf.category, 'pdf');
    assert.equal(pdf.extLabel, 'PDF');
    assert.equal(pdf.typeLabel, 'PDF Document');
    assert.equal(pdf.isPdf, true);

    // DocumentPicker on Android often returns application/octet-stream for archives/docs
    const zip = classifyAttachment('application/octet-stream', 'project-assets.zip');
    assert.equal(zip.category, 'archive');
    assert.equal(zip.extLabel, 'ZIP');
    assert.equal(zip.isArchive, true);

    const docx = classifyAttachment(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'specification.docx'
    );
    assert.equal(docx.category, 'document');
    assert.equal(docx.extLabel, 'DOCX');

    const xlsx = classifyAttachment('application/octet-stream', 'budget.xlsx');
    assert.equal(xlsx.category, 'spreadsheet');
    assert.equal(xlsx.extLabel, 'XLSX');

    const pptx = classifyAttachment('application/octet-stream', 'deck.pptx');
    assert.equal(pptx.category, 'presentation');
    assert.equal(pptx.extLabel, 'PPTX');

    const video = classifyAttachment('video/mp4', 'clip.mp4');
    assert.equal(video.category, 'video');
    assert.equal(video.extLabel, 'MP4');
    assert.equal(video.isVideo, true);

    const audio = classifyAttachment('audio/mpeg', 'podcast.mp3');
    assert.equal(audio.category, 'audio');
    assert.equal(audio.extLabel, 'MP3');
    assert.equal(audio.isAudio, true);

    const image = classifyAttachment('image/webp', 'photo.webp');
    assert.equal(image.category, 'image');
    assert.equal(image.extLabel, 'WEBP');
    assert.equal(image.isImage, true);
  });

  it('derives readable extensions from MIME types when filenames lack extensions', () => {
    assert.equal(getFileExtension('report', 'application/pdf'), 'PDF');
    assert.equal(
      getFileExtension(
        'sheet',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      ),
      'XLSX'
    );
    assert.equal(getFileExtension('archive', 'application/octet-stream'), 'FILE');
  });

  it('formats byte sizes, media durations, local URIs, and safe cache names', () => {
    assert.equal(formatAttachmentBytes(0), '0 B');
    assert.equal(formatAttachmentBytes(512), '512 B');
    assert.equal(formatAttachmentBytes(1536), '1.5 KB');
    assert.equal(formatAttachmentBytes(2.5 * 1024 * 1024), '2.5 MB');
    assert.equal(formatMediaDuration(75, 's'), '1:15');
    assert.equal(formatMediaDuration(125_000, 'ms'), '2:05');
    assert.equal(formatMediaDuration(3665, 's'), '1:01:05');
    assert.equal(isLocalAttachmentUri('file:///data/test.mp4'), true);
    assert.equal(isLocalAttachmentUri('https://example.com/test.mp4'), false);
    assert.equal(sanitizeAttachmentFileName('my doc (1).pdf'), 'my_doc__1_.pdf');
  });

  it('builds deterministic normalized waveform bars for audio attachments', () => {
    const a1 = buildWaveformBars('att-1', 20);
    const a2 = buildWaveformBars('att-1', 20);
    const b = buildWaveformBars('att-2', 20);

    assert.equal(a1.length, 20);
    assert.deepEqual(a1, a2);
    assert.notDeepEqual(a1, b);
    for (const val of a1) {
      assert.ok(val >= 0.22 && val <= 1);
    }
  });
});
