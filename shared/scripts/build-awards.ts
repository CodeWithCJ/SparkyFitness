/**
 * Checks every event in the repo-root `awards/` folder and writes the list
 * servers fetch (`awards/index.json`) and the copy a release carries
 * (`src/achievements/awardEvents.generated.ts`).
 *
 *   pnpm run awards:build   writes both
 *   pnpm run awards:check   fails when a file is invalid or a list is stale
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AWARD_EVENTS_FORMAT,
  AWARD_EVENTS_MAX,
  awardEventSchema,
  type AwardEvent,
} from '../src/achievements/events.ts';

const here = dirname(fileURLToPath(import.meta.url));
const folder = join(here, '../../awards');
const indexPath = join(folder, 'index.json');
const bundledPath = join(here, '../src/achievements/awardEvents.generated.ts');

/** Flat `key: value` lines between two `---`, then the description. */
function parseAward(text: string): Record<string, unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error('must start with a --- block of settings');
  const fields: Record<string, unknown> = {};
  for (const row of match[1]!.split(/\r?\n/)) {
    if (!row.trim()) continue;
    const parts = /^([a-z]+):\s*(.+?)\s*$/.exec(row);
    if (!parts) throw new Error(`cannot read the line "${row}"`);
    const [, key, value] = parts as unknown as [string, string, string];
    if (key in fields || key === 'description')
      throw new Error(`"${key}" is not allowed here or is there twice`);
    if (key === 'active') {
      if (value !== 'true' && value !== 'false')
        throw new Error('active must be true or false');
      fields[key] = value === 'true';
    } else fields[key] = key === 'target' ? Number(value) : value;
  }
  return { ...fields, description: match[2]!.replace(/\s+/g, ' ').trim() };
}

const events: AwardEvent[] = [];
const problems: string[] = [];
for (const file of readdirSync(folder).sort()) {
  if (!file.endsWith('.md') || file === 'README.md') continue;
  try {
    const event = awardEventSchema.parse(
      parseAward(readFileSync(join(folder, file), 'utf8'))
    );
    if (file !== `${event.id}.md`)
      throw new Error(`the file must be named ${event.id}.md`);
    events.push(event);
  } catch (error) {
    problems.push(
      `awards/${file}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}
if (events.length > AWARD_EVENTS_MAX)
  problems.push(`awards/: at most ${AWARD_EVENTS_MAX} events`);
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}

events.sort((a, b) =>
  a.starts === b.starts
    ? a.id.localeCompare(b.id, 'en')
    : a.starts < b.starts
      ? -1
      : 1
);
const list = JSON.stringify({ format: AWARD_EVENTS_FORMAT, events }, null, 2);
// An event's text comes from the awards folder in one language, like the
// announcement, so the shared string audit leaves these lines out.
const bundled = list.replace(
  /^( +"(?:title|description)": .*)$/gm,
  '$1 // i18n-ignore'
);
const outputs: [string, string][] = [
  [indexPath, `${list}\n`],
  [
    bundledPath,
    `/** Made by scripts/build-awards.ts from the repo-root awards/ folder. Do not edit. */\nexport const BUNDLED_AWARD_EVENTS: unknown = ${bundled};\n`,
  ],
];
const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};
if (process.argv.includes('--check')) {
  if (outputs.some(([path, text]) => read(path) !== text)) {
    console.error(
      'The award lists are out of date. Run "pnpm run awards:build" in shared/ and commit the result.'
    );
    process.exit(1);
  }
} else for (const [path, text] of outputs) writeFileSync(path, text);
console.log(`${events.length} award events are valid.`);
