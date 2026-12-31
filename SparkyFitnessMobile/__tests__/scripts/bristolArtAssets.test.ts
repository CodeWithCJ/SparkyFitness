import { execFileSync } from 'node:child_process';
import path from 'node:path';

it('keeps the watch and widget pictures in step with the shared art', () => {
  const script = path.join(__dirname, '../../scripts/generate-bristol-art.mjs');
  expect(() =>
    execFileSync(process.execPath, [script, '--check'], { stdio: 'pipe' })
  ).not.toThrow();
});
