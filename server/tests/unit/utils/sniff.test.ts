/**
 * @file sniff.test.ts
 * @description Unit test cho utils/sniff: nhận loại file từ các byte đầu, không tin tên hay type khai báo.
 */

import { sniff } from '../../../src/utils/sniff';

const bytes = (...parts: (number[] | string)[]) =>
  Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))));

describe('sniff', () => {
  it.each([
    [bytes([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg', 'image'],
    [bytes([0x89], 'PNG\r\n\x1a\n'), 'image/png', 'image'],
    [bytes('GIF89a'), 'image/gif', 'image'],
    [bytes('RIFF', [0, 0, 0, 0], 'WEBPVP8 '), 'image/webp', 'image'],
    [bytes([0, 0, 0, 0x1c], 'ftypavif'), 'image/avif', 'image'],
    [bytes([0, 0, 0, 0x18], 'ftypisom'), 'video/mp4', 'video'],
    [bytes([0, 0, 0, 0x14], 'ftypqt  '), 'video/quicktime', 'video'],
    [bytes([0x1a, 0x45, 0xdf, 0xa3]), 'video/webm', 'video'],
    [bytes('ID3', [4, 0]), 'audio/mpeg', 'audio'],
    [bytes('OggS', [0]), 'audio/ogg', 'audio'],
    [bytes('RIFF', [0, 0, 0, 0], 'WAVEfmt '), 'audio/wav', 'audio'],
    [bytes('%PDF-1.7'), 'application/pdf', 'file'],
    [bytes('PK', [3, 4]), 'application/zip', 'file'],
  ])('recognises %#', (head, mime, kind) => {
    expect(sniff(head)).toMatchObject({ mime, kind });
  });

  it('refuses HEIC, executables and unknown binary', () => {
    expect(sniff(bytes([0, 0, 0, 0x18], 'ftypheic'))).toBeNull();
    expect(sniff(bytes('MZ', [0x90, 0, 3, 0]), 'application/octet-stream')).toBeNull();
    expect(sniff(bytes([0xde, 0xad, 0xbe, 0xef, 0]))).toBeNull();
  });

  it('takes text only when it was sent as text', () => {
    expect(sniff(Buffer.from('a,b\n1,2'), 'text/csv')).toMatchObject({ mime: 'text/csv', ext: '.csv' });
    expect(sniff(Buffer.from('hello'))).toMatchObject({ mime: 'text/plain', ext: '.txt' });
    expect(sniff(Buffer.from('<svg onload=alert(1)>'), 'image/svg+xml')).toBeNull();
    expect(sniff(Buffer.from('MZ'), 'application/x-msdownload')).toBeNull();
  });

  it('uses the declared type only to name Office files inside a zip', () => {
    const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    expect(sniff(bytes('PK', [3, 4]), docx)).toMatchObject({ mime: docx, ext: '.docx' });
    expect(sniff(bytes('PK', [3, 4]), 'image/png')).toMatchObject({ mime: 'application/zip' });
  });
});
