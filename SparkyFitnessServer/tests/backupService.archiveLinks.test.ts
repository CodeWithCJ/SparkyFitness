import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/backupSettingsRepository.js', () => ({ default: {} }));

import {
  assertOnlyFilesAndDirectories,
  psqlKnowsRestrict,
} from '../services/backupService.js';

let root: string;
let outside: string;

beforeEach(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-links-'));
  root = path.join(base, 'uploads');
  outside = path.join(base, 'outside.txt');
  fs.mkdirSync(path.join(root, 'a', 'b'), { recursive: true });
  fs.writeFileSync(path.join(root, 'a', 'one.png'), 'x');
  fs.writeFileSync(path.join(root, 'a', 'b', 'two.png'), 'y');
  fs.writeFileSync(outside, 'secret');
});

afterEach(() => {
  fs.rmSync(path.dirname(root), { recursive: true, force: true });
});

describe('assertOnlyFilesAndDirectories', () => {
  it('accepts a tree of files and folders, and an empty folder', async () => {
    fs.mkdirSync(path.join(root, 'empty'));
    await expect(assertOnlyFilesAndDirectories(root)).resolves.toBeUndefined();
  });

  it('refuses a symbolic link and names it', async () => {
    fs.symlinkSync(outside, path.join(root, 'a', 'b', 'link.png'));
    await expect(assertOnlyFilesAndDirectories(root)).rejects.toThrow(
      `symbolic link ("${path.join('a', 'b', 'link.png')}")`
    );
  });

  it('refuses a symbolic link to a folder without following it', async () => {
    fs.symlinkSync(path.dirname(root), path.join(root, 'up'));
    await expect(assertOnlyFilesAndDirectories(root)).rejects.toThrow(
      /symbolic link \("up"\)/
    );
  });

  it('refuses a file with another hard link', async () => {
    fs.linkSync(outside, path.join(root, 'a', 'hard.png'));
    await expect(assertOnlyFilesAndDirectories(root)).rejects.toThrow(
      `more than one hard link ("${path.join('a', 'hard.png')}")`
    );
  });
});

describe('psqlKnowsRestrict', () => {
  it.each([
    ['psql (PostgreSQL) 18.4 (Homebrew)', true],
    ['psql (PostgreSQL) 18.0', true],
    ['psql (PostgreSQL) 19.1', true],
    ['psql (PostgreSQL) 17.6', true],
    ['psql (PostgreSQL) 17.5', false],
    ['psql (PostgreSQL) 16.10', true],
    ['psql (PostgreSQL) 16.9', false],
    ['psql (PostgreSQL) 15.14', true],
    ['psql (PostgreSQL) 15.13', false],
    ['psql (PostgreSQL) 14.19', true],
    ['psql (PostgreSQL) 14.18', false],
    ['psql (PostgreSQL) 13.22', true],
    ['psql (PostgreSQL) 13.21', false],
    ['psql (PostgreSQL) 12.22', false],
    ['something unreadable', true],
    ['', true],
  ])('%s -> %s', (text, expected) => {
    expect(psqlKnowsRestrict(text)).toBe(expected);
  });
});
