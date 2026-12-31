import test from 'node:test';
import assert from 'node:assert/strict';
import * as path from 'path';
import {
  decodeWindowsCredentialBlob,
  getAppStoragePath,
  isAntigravityLanguageServerCommand,
  prepareWindowsCredentialBlob,
} from '../services/switchService';

test('getAppStoragePath resolves Linux and Windows paths', () => {
  assert.equal(
    getAppStoragePath('linux', {}, '/home/alice'),
    path.join('/home/alice', '.config', 'Antigravity', 'app_storage.json')
  );
  assert.equal(
    getAppStoragePath('win32', { APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming' }, 'C:\\Users\\Alice'),
    path.join('C:\\Users\\Alice\\AppData\\Roaming', 'Antigravity', 'app_storage.json')
  );
  assert.equal(
    getAppStoragePath('win32', {}, 'C:\\Users\\Alice'),
    path.join('C:\\Users\\Alice', 'AppData', 'Roaming', 'Antigravity', 'app_storage.json')
  );
});

test('isAntigravityLanguageServerCommand matches target subprocesses safely on Windows and Linux', () => {
  // Windows language server & agy hub
  assert.equal(
    isAntigravityLanguageServerCommand(
      '"C:\\Users\\Alice\\AppData\\Local\\Programs\\Antigravity\\resources\\app\\language_server_windows_x64.exe" --standalone',
      'language_server_windows_x64.exe',
      'win32'
    ),
    true
  );
  assert.equal(
    isAntigravityLanguageServerCommand(
      'C:\\Users\\Alice\\.gemini\\bin\\agy.exe --hub --port=1234',
      'agy.exe',
      'win32'
    ),
    true
  );
  // Windows safety exclusions
  assert.equal(
    isAntigravityLanguageServerCommand(
      '"C:\\Users\\Alice\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe"',
      'Antigravity.exe',
      'win32'
    ),
    false
  );
  assert.equal(
    isAntigravityLanguageServerCommand(
      '"C:\\Program Files\\Microsoft VS Code\\Code.exe" --language_server Antigravity',
      'Code.exe',
      'win32'
    ),
    false
  );
  assert.equal(
    isAntigravityLanguageServerCommand(
      'node.exe C:\\work\\unrelated-language_server.js',
      'node.exe',
      'win32'
    ),
    false
  );

  // Linux behavior preserved
  assert.equal(
    isAntigravityLanguageServerCommand('/opt/Antigravity/language_server_linux_x64 --standalone', undefined, 'linux'),
    true
  );
  assert.equal(
    isAntigravityLanguageServerCommand('/home/alice/.gemini/bin/agy --hub', undefined, 'linux'),
    true
  );
  assert.equal(
    isAntigravityLanguageServerCommand('/opt/Antigravity/antigravity', undefined, 'linux'),
    false
  );
});

test('prepareWindowsCredentialBlob keeps small payloads and trims id_token when exceeding 2560 bytes', () => {
  const small = JSON.stringify({
    token: { access_token: 'ya29.abc', refresh_token: '1//def' },
    auth_method: 'consumer',
    id_token_email: 'a@example.com',
    id_token: 'header.payload.sig',
  });
  const kept = prepareWindowsCredentialBlob(small);
  assert.equal(kept.trimmedIdToken, false);
  assert.equal(kept.blob.toString('utf8'), small);

  const huge = JSON.stringify({
    token: { access_token: 'ya29.abc', refresh_token: '1//def' },
    auth_method: 'consumer',
    id_token_email: 'a@example.com',
    id_token: 'x'.repeat(2700),
  });
  const trimmed = prepareWindowsCredentialBlob(huge);
  assert.equal(trimmed.trimmedIdToken, true);
  assert.ok(trimmed.blob.length <= 2560);
  const parsed = JSON.parse(trimmed.blob.toString('utf8')) as Record<string, unknown>;
  assert.equal(parsed.id_token, undefined);
  assert.equal(parsed.id_token_email, 'a@example.com');
  assert.ok(parsed.token);
});

test('decodeWindowsCredentialBlob supports UTF-8, null padding, and UTF-16LE JSON', () => {
  const sample = JSON.stringify({ id_token_email: 'a@example.com' });
  assert.equal(decodeWindowsCredentialBlob(Buffer.from(sample, 'utf8')), sample);
  assert.equal(decodeWindowsCredentialBlob(Buffer.from(`${sample}\0\0`, 'utf8')), sample);
  assert.equal(decodeWindowsCredentialBlob(Buffer.from(sample, 'utf16le')), sample);
  assert.equal(decodeWindowsCredentialBlob(Buffer.alloc(0)), '');
});
