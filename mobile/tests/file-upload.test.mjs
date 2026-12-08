import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendUploadFile, toNativeFormDataFile } from '../src/services/files/multipart-part.ts';

test('toNativeFormDataFile builds a React Native FormData uri/name/type part', () => {
  const part = toNativeFormDataFile(
    { uri: 'content://picker/doc.pdf', name: 'understanding.pdf', mimeType: 'application/pdf' },
    'file:///data/user/0/app/cache/DocumentPicker/understanding.pdf',
    '',
  );
  assert.deepEqual(part, {
    uri: 'file:///data/user/0/app/cache/DocumentPicker/understanding.pdf',
    name: 'understanding.pdf',
    type: 'application/pdf',
  });

  const fallback = toNativeFormDataFile(
    { uri: 'file:///tmp/notes.bin', name: 'notes.bin', mimeType: '   ' },
    '',
    null,
  );
  assert.deepEqual(fallback, {
    uri: 'file:///tmp/notes.bin',
    name: 'notes.bin',
    type: 'application/octet-stream',
  });

  assert.throws(() => toNativeFormDataFile({ uri: ' ', name: 'a.pdf' }, ''));
});

test('appendUploadFile preserves { uri, name, type } on native and passes filename on web Blob', () => {
  const nativeCalls = [];
  const nativeFormData = {
    append(...args) {
      nativeCalls.push(args);
    },
  };
  const nativePart = toNativeFormDataFile(
    { uri: 'file:///cache/ud.pdf', name: 'ud.pdf', mimeType: 'application/pdf' },
    'file:///cache/ud.pdf',
  );
  appendUploadFile(nativeFormData, 'file', nativePart, 'ud.pdf');
  assert.equal(nativeCalls.length, 1);
  assert.deepEqual(nativeCalls[0], [
    'file',
    { uri: 'file:///cache/ud.pdf', name: 'ud.pdf', type: 'application/pdf' },
  ]);
  assert.equal(typeof nativeCalls[0][1].uri, 'string');
  assert.equal(typeof nativeCalls[0][1].type, 'string');

  const webCalls = [];
  const webFormData = {
    append(...args) {
      webCalls.push(args);
    },
  };
  const blob = new Blob(['hello'], { type: 'text/plain' });
  appendUploadFile(webFormData, 'file', blob, 'hello.txt');
  assert.equal(webCalls.length, 1);
  assert.equal(webCalls[0][0], 'file');
  assert.equal(webCalls[0][1], blob);
  assert.equal(webCalls[0][2], 'hello.txt');
});
