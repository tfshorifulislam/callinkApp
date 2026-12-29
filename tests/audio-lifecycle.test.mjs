import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'expo-file-system') {
      return { url: 'virtual:expo-file-system-audio-test', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'virtual:expo-file-system-audio-test') {
      return {
        format: 'module',
        source: `
          export class File {
            constructor(uri) { this.uri = uri; this.exists = false; }
            delete() {}
          }
        `,
        shortCircuit: true,
      };
    }
    if (url.startsWith('file://') && url.endsWith('.ts')) {
      const source = fs.readFileSync(fileURLToPath(url), 'utf8');
      const transpiled = ts.transpileModule(source, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
        fileName: fileURLToPath(url),
      });
      return { format: 'module', source: transpiled.outputText, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { ChatAudioPlaybackCoordinator, deleteTempAudioFile } = await import(
  '../src/services/chat/audio-lifecycle.ts'
);

describe('ChatAudioPlaybackCoordinator & temp audio cleanup', () => {
  it('pauses the previously active player when a new voice or attachment player claims playback', () => {
    const coordinator = new ChatAudioPlaybackCoordinator();
    let pausedA = 0;
    let pausedB = 0;

    coordinator.claim('voice:1', () => {
      pausedA += 1;
    });
    assert.equal(coordinator.getActiveToken(), 'voice:1');
    assert.equal(pausedA, 0);

    // Claiming with a second player pauses the first.
    coordinator.claim('attachment-audio:2', () => {
      pausedB += 1;
    });
    assert.equal(pausedA, 1);
    assert.equal(pausedB, 0);
    assert.equal(coordinator.getActiveToken(), 'attachment-audio:2');

    // Releasing an old token does not clear the current active token.
    coordinator.release('voice:1');
    assert.equal(coordinator.getActiveToken(), 'attachment-audio:2');

    // pauseAll pauses the active player (e.g. on blur, unmount, or incoming call).
    coordinator.pauseAll();
    assert.equal(pausedB, 1);
    assert.equal(coordinator.getActiveToken(), null);
  });

  it('deletes local temporary recording files while ignoring remote URLs and empty values', () => {
    const deleted = [];
    const mockDelete = (uri) => deleted.push(uri);

    assert.equal(deleteTempAudioFile(null, mockDelete), false);
    assert.equal(deleteTempAudioFile('', mockDelete), false);
    assert.equal(deleteTempAudioFile('https://cdn.example.com/voice.m4a', mockDelete), false);
    assert.equal(deleteTempAudioFile('file:///cache/Audio/rec-1.m4a', mockDelete), true);
    assert.deepEqual(deleted, ['file:///cache/Audio/rec-1.m4a']);
  });

  it('enforces synchronous recording guard, blur/unmount/call cleanup, and temp cleanup in chat & composer', () => {
    const chatSrc = fs.readFileSync(
      path.join(projectRoot, 'src/app/(app)/chat/[id].tsx'),
      'utf8'
    );
    assert.match(chatSrc, /startingRecordingRef/);
    assert.match(chatSrc, /isRecordingActiveRef/);
    assert.match(chatSrc, /chatAudioCoordinator\.pauseAll\(\)/);
    assert.match(chatSrc, /deleteTempAudioFile\(recordedUri\)/);
    assert.match(chatSrc, /stopAndCleanupRecorder/);

    const composerSrc = fs.readFileSync(
      path.join(projectRoot, 'src/components/home/StatusComposerModal.tsx'),
      'utf8'
    );
    assert.match(composerSrc, /startingRecordingRef/);
    assert.match(composerSrc, /recordedAudioUriRef/);
    assert.match(composerSrc, /deleteTempAudioFile/);

    const voiceBubbleSrc = fs.readFileSync(
      path.join(projectRoot, 'src/components/message/chat/VoiceMessageBubble.tsx'),
      'utf8'
    );
    assert.match(voiceBubbleSrc, /chatAudioCoordinator\.claim/);
    assert.match(voiceBubbleSrc, /chatAudioCoordinator\.release/);
    assert.match(voiceBubbleSrc, /attachmentId/);
  });
});
