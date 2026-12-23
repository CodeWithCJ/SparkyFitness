import { describe, expect, it, vi } from 'vitest';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/backupSettingsRepository.js', () => ({ default: {} }));

import { skipStatementsThisInstallCannotRun } from '../services/backupService.js';

const ROLES = {
  existing: new Set(['sparky', 'sparky_app', 'Mixed Case', 'postgres']),
  actAs: new Set(['sparky']),
};

async function filter(chunks: Array<string | Buffer>): Promise<string> {
  async function* source() {
    for (const chunk of chunks) yield Buffer.from(chunk);
  }
  let out = '';
  for await (const piece of skipStatementsThisInstallCannotRun(ROLES)(
    source()
  )) {
    out += piece;
  }
  return out;
}

const lines = (...all: string[]) => all.map((line) => `${line}\n`).join('');

describe('skipStatementsThisInstallCannotRun', () => {
  it('drops ownership and the statements only a superuser may run', async () => {
    expect(
      await filter([
        lines(
          'ALTER SCHEMA public OWNER TO postgres;',
          "COMMENT ON SCHEMA public IS 'standard public schema';",
          'CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA public;',
          "COMMENT ON EXTENSION pg_stat_statements IS 'track statistics';",
          // A superuser's extension a restore in place keeps: only its owner
          // may comment it, and CREATE EXTENSION sets the same comment.
          'CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;',
          'COMMENT ON EXTENSION "uuid-ossp" IS \'generate universally unique identifiers (UUIDs)\';',
          'CREATE TABLE public.t (v text);',
          'ALTER TABLE public.t OWNER TO sparky;',
          'ALTER FUNCTION public.f() OWNER TO someone_else;'
        ),
      ])
    ).toBe(
      lines(
        'CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;',
        'CREATE TABLE public.t (v text);'
      )
    );
  });

  it('drops grants and revokes naming a role this install lacks or the restoring user cannot act for, keeping the rest', async () => {
    expect(
      await filter([
        lines(
          'GRANT SELECT ON TABLE public.t TO sparky_app;',
          'GRANT SELECT ON TABLE public.t TO other_app;',
          'GRANT ALL ON TABLE public.t TO sparky_app, other_app WITH GRANT OPTION;',
          'REVOKE ALL ON TABLE public.t FROM PUBLIC;',
          'REVOKE ALL ON TABLE public.t FROM other_app;',
          'GRANT USAGE ON SCHEMA public TO "Mixed Case";',
          'GRANT USAGE ON SCHEMA public TO mixed_case;',
          'ALTER DEFAULT PRIVILEGES FOR ROLE sparky IN SCHEMA public GRANT SELECT ON TABLES TO sparky_app;',
          'ALTER DEFAULT PRIVILEGES FOR ROLE old_owner IN SCHEMA public GRANT SELECT ON TABLES TO sparky_app;',
          'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT SELECT ON TABLES TO sparky_app;',
          'GRANT SELECT ON TABLE public.t TO sparky_app GRANTED BY postgres;',
          'GRANT SELECT ON TABLE public.t TO sparky_app GRANTED BY sparky;'
        ),
      ])
    ).toBe(
      lines(
        'GRANT SELECT ON TABLE public.t TO sparky_app;',
        'REVOKE ALL ON TABLE public.t FROM PUBLIC;',
        'GRANT USAGE ON SCHEMA public TO "Mixed Case";',
        'ALTER DEFAULT PRIVILEGES FOR ROLE sparky IN SCHEMA public GRANT SELECT ON TABLES TO sparky_app;',
        'GRANT SELECT ON TABLE public.t TO sparky_app GRANTED BY sparky;'
      )
    );
  });

  it('never drops a COPY data row, even one that reads like a skipped statement', async () => {
    const dump = lines(
      'COPY public.t (v) FROM stdin;',
      'ALTER SCHEMA public OWNER TO postgres;',
      'GRANT SELECT ON TABLE public.t TO other_app;',
      '\\.',
      'ALTER SCHEMA public OWNER TO postgres;'
    );

    expect(await filter([dump])).toBe(
      lines(
        'COPY public.t (v) FROM stdin;',
        'ALTER SCHEMA public OWNER TO postgres;',
        'GRANT SELECT ON TABLE public.t TO other_app;',
        '\\.'
      )
    );
  });

  it('handles lines and multi-byte characters split across chunks', async () => {
    const bytes = Buffer.from(
      "INSERT INTO t VALUES ('café');\nALTER TABLE t OWNER TO x;\nSELECT 1;"
    );
    const cut = bytes.indexOf(Buffer.from('é')) + 1;

    expect(
      await filter([
        bytes.subarray(0, cut),
        bytes.subarray(cut, cut + 20),
        bytes.subarray(cut + 20),
      ])
    ).toBe("INSERT INTO t VALUES ('café');\nSELECT 1;");
  });
});

describe('pg_dump restrict lines', () => {
  it("drops the dump's own \\restrict and \\unrestrict lines", async () => {
    expect(
      await filter([
        lines(
          '\\restrict AbC123xyz',
          'CREATE TABLE public.t (v text);',
          '\\unrestrict AbC123xyz'
        ),
      ])
    ).toBe(lines('CREATE TABLE public.t (v text);'));
  });

  it('drops them with a carriage return at the end of the line', async () => {
    expect(
      await filter([
        '\\restrict AbC123xyz\r\nCREATE TABLE public.t (v text);\r\n\\unrestrict AbC123xyz\r\n',
      ])
    ).toBe('CREATE TABLE public.t (v text);\r\n');
  });

  it('keeps the same text inside COPY data', async () => {
    const copy = lines(
      'COPY public.t (v) FROM stdin;',
      '\\restrict AbC123xyz',
      '\\unrestrict AbC123xyz',
      '\\.'
    );
    expect(await filter([copy])).toBe(copy);
  });

  it('filters again once the COPY block has ended', async () => {
    expect(
      await filter([
        lines(
          'COPY public.t (v) FROM stdin;',
          'x',
          '\\.',
          '\\unrestrict AbC123xyz'
        ),
      ])
    ).toBe(lines('COPY public.t (v) FROM stdin;', 'x', '\\.'));
  });

  it('finds the line when a chunk ends in the middle of it', async () => {
    expect(
      await filter([
        '\\restr',
        'ict AbC123xyz\nSELECT 1;\n\\unrest',
        'rict AbC123xyz\n',
      ])
    ).toBe(lines('SELECT 1;'));
  });

  it('drops any line that starts an \\unrestrict command, whatever follows', async () => {
    expect(
      await filter([
        lines('\\unrestrict `touch x`', '\\unrestrict', 'SELECT 1;'),
      ])
    ).toBe(lines('SELECT 1;'));
  });

  it('keeps other backslash lines and near misses for psql to refuse', async () => {
    const text = lines('\\restrict', '\\restrict bad key', '\\! id');
    expect(await filter([text])).toBe(text);
  });
});
