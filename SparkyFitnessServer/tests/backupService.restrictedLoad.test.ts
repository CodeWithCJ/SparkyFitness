/**
 * The dump is loaded through psql in restricted mode: the first bytes psql
 * reads are this load's own \restrict line, with a new key for each load,
 * before BEGIN for a restore in place.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import zlib from 'zlib';

const mocks = vi.hoisted(() => ({
  spawned: [] as Array<{ args: string[]; stdin: string }>,
}));

vi.mock('child_process', () => {
  const execFile = vi.fn();
  const spawn = (_file: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & {
      stdin: PassThrough;
      stderr: PassThrough;
    };
    child.stdin = new PassThrough();
    child.stderr = new PassThrough();
    const record = { args, stdin: '' };
    mocks.spawned.push(record);
    child.stdin.on('data', (chunk: Buffer) => {
      record.stdin += chunk.toString('utf8');
    });
    child.stdin.on('end', () => setImmediate(() => child.emit('close', 0)));
    return child;
  };
  return { execFile, spawn, default: { execFile, spawn } };
});
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/backupSettingsRepository.js', () => ({ default: {} }));

import { loadDump } from '../services/backupService.js';

const ROLES = { existing: new Set<string>(), actAs: new Set<string>() };
let dumpPath: string;

beforeEach(() => {
  mocks.spawned.length = 0;
  process.env.SPARKY_FITNESS_DB_HOST = 'localhost';
  process.env.SPARKY_FITNESS_DB_PORT = '5432';
  process.env.SPARKY_FITNESS_DB_USER = 'u';
  dumpPath = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), 'restricted-load-')),
    'dump.sql.gz'
  );
  fs.writeFileSync(
    dumpPath,
    zlib.gzipSync(
      '\\restrict fromDump1\nCREATE TABLE t (v text);\n\\unrestrict fromDump1\n'
    )
  );
});

const restrictLine = /^\\restrict ([0-9a-f]{64})\n/;

describe('loadDump restricted mode', () => {
  it('starts a load beside the live database with its own \\restrict line', async () => {
    await loadDump(dumpPath, 'staging', ROLES);
    const { stdin, args } = mocks.spawned[0]!;
    expect(stdin).toMatch(restrictLine);
    expect(stdin.slice(stdin.indexOf('\n') + 1)).toBe(
      'CREATE TABLE t (v text);\n'
    );
    expect(args).toContain('-X');
    expect(args).toContain('ON_ERROR_STOP=1');
  });

  it('puts \\restrict before BEGIN for a restore in place', async () => {
    await loadDump(dumpPath, 'live', ROLES, {
      before: 'SELECT 1;\n',
      after: 'SELECT 2;\n',
      comment: 'restored',
      session: 'sparkyfitness-restore-test',
    });
    const { stdin } = mocks.spawned[0]!;
    expect(stdin).toMatch(restrictLine);
    expect(stdin).toMatch(/^\\restrict [0-9a-f]{64}\nBEGIN;\nSELECT 1;\n/);
    expect(stdin.endsWith('SELECT 2;\nCOMMIT;\n')).toBe(true);
    // The dump's own restrict lines are gone: psql refuses a second one.
    expect(stdin.match(/\\restrict/g)).toHaveLength(1);
    expect(stdin).not.toContain('unrestrict');
  });

  it('uses a different key for every load and never logs it', async () => {
    await loadDump(dumpPath, 'one', ROLES);
    await loadDump(dumpPath, 'two', ROLES);
    const keys = mocks.spawned.map((s) => restrictLine.exec(s.stdin)?.[1]);
    expect(keys[0]).toBeDefined();
    expect(keys[0]).not.toBe(keys[1]);
    const { log } = await import('../config/logging.js');
    for (const call of vi.mocked(log).mock.calls) {
      expect(JSON.stringify(call)).not.toContain(keys[0]);
    }
  });
});
