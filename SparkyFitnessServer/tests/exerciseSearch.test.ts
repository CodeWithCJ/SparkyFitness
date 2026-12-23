import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import exerciseDb from '../models/exercise.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
}));

describe('exercise model search query builder', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [{ count: '10' }] }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getExercisesWithPagination', () => {
    it('handles empty search terms without building ILIKE clauses or relevance order', async () => {
      await exerciseDb.getExercisesWithPagination(
        'user-1',
        '',
        null,
        null,
        [],
        [],
        10,
        0
      );

      expect(mockClient.query).toHaveBeenCalled();
      const [sql, params] = mockClient.query.mock.calls[0];
      expect(sql).not.toContain('ILIKE');
      expect(sql).toContain('ORDER BY name ASC');
      // The only queryParams should be limit and offset
      expect(params).toEqual([10, 0]);
    });

    it('splits multi-word search queries and prioritizes exact match in order clause', async () => {
      await exerciseDb.getExercisesWithPagination(
        'user-1',
        'lunge barbell',
        null,
        null,
        [],
        [],
        10,
        0
      );

      expect(mockClient.query).toHaveBeenCalled();
      const [sql, params] = mockClient.query.mock.calls[0];

      // Split terms should be first for WHERE clause
      expect(params[0]).toBe('%lunge%');
      expect(params[1]).toBe('%barbell%');
      expect(params.slice(2, 6)).toEqual([
        'lunge barbell',
        'lunge barbell%',
        '(^|\\W)lunge barbell(\\W|$)',
        '%lunge barbell%',
      ]);

      expect(sql).toContain('unaccent(name) ILIKE unaccent($1)');
      expect(sql).toContain('unaccent(name) ILIKE unaccent($2)');
      expect(sql).toContain(
        '(CASE WHEN LOWER(unaccent(name)) = LOWER(unaccent($3::text)) THEN 0 WHEN unaccent(name) ILIKE unaccent($4::text) THEN 1 WHEN unaccent(name) ~* unaccent($5::text) THEN 2 WHEN unaccent(name) ILIKE unaccent($6::text) THEN 3 ELSE 4 END), name ASC'
      );
    });

    it('cleans surrounding punctuation from search terms', async () => {
      await exerciseDb.getExercisesWithPagination(
        'user-1',
        'lunge (barbell), leg!',
        null,
        null,
        [],
        [],
        10,
        0
      );

      expect(mockClient.query).toHaveBeenCalled();
      const [, params] = mockClient.query.mock.calls[0];

      // Should split on whitespace and replace leading/trailing punctuation: ["lunge", "barbell", "leg"]
      expect(params[0]).toBe('%lunge%');
      expect(params[1]).toBe('%barbell%');
      expect(params[2]).toBe('%leg%');
    });
  });

  it('uses the same case-insensitive library category and muscle filters for rows and counts', async () => {
    await exerciseDb.getExercisesWithPagination(
      'user-1',
      null,
      'mobility',
      'mine',
      [],
      ['shoulders'],
      10,
      0
    );
    await exerciseDb.countExercises(
      'user-1',
      null,
      'mobility',
      'mine',
      [],
      ['shoulders']
    );
    for (const [sql] of mockClient.query.mock.calls) {
      expect(sql).toContain('LOWER(BTRIM(category)) = LOWER(BTRIM($1))');
      expect(sql).toContain(
        'primary_muscles::jsonb ?| ARRAY[$3] OR secondary_muscles::jsonb ?| ARRAY[$3]'
      );
    }
    expect(mockClient.query.mock.calls[0]?.[1]).toEqual([
      'mobility',
      'user-1',
      'shoulders',
      10,
      0,
    ]);
    expect(mockClient.query.mock.calls[1]?.[1]).toEqual([
      'mobility',
      'user-1',
      'shoulders',
    ]);
  });

  it("matches equipment tags or the account's own links in every query", async () => {
    const equipment = ['barbell', 'machine'];
    await exerciseDb.getExercisesWithPagination(
      'user-1',
      null,
      null,
      null,
      equipment,
      [],
      10,
      0
    );
    await exerciseDb.countExercises('user-1', null, null, null, equipment, []);
    await exerciseDb.searchExercises(null, 'user-1', equipment, []);
    await exerciseDb.searchExercisesPaginated(
      null,
      'user-1',
      equipment,
      [],
      10,
      0
    );
    // Rows and count for the list, one search, and count plus rows for the
    // paginated search: every one must use the same match.
    const calls = mockClient.query.mock.calls;
    expect(calls).toHaveLength(5);
    for (const [sql, params] of calls) {
      expect(sql).toMatch(/equipment::jsonb \?\| \$\d+::text\[\]/);
      expect(sql).toContain('FROM exercise_equipment_links l');
      expect(sql).toContain('l.exercise_id = exercises.id');
      // Tags exactly as given (one bounded array), then the bar kinds and
      // machine flag that count as them, then whose links.
      expect(params).toEqual(
        expect.arrayContaining([
          ['barbell', 'machine'],
          ['barbell', 'womens', 'trap', 'other'],
          true,
          'user-1',
        ])
      );
    }
  });

  describe('countExercises', () => {
    it('uses split terms but does not push exact match parameter for counting', async () => {
      await exerciseDb.countExercises(
        'user-1',
        'lunge barbell',
        null,
        null,
        [],
        []
      );

      expect(mockClient.query).toHaveBeenCalled();
      const [sql, params] = mockClient.query.mock.calls[0];

      // Counting doesn't order, so it doesn't need the exact match pattern.
      // It should only have the split term patterns.
      expect(params).toEqual(['%lunge%', '%barbell%']);
      expect(sql).toContain('SELECT COUNT(*)');
      expect(sql).toContain(
        'unaccent(name) ILIKE unaccent($1) AND unaccent(name) ILIKE unaccent($2)'
      );
    });
  });

  describe('searchExercises', () => {
    it('applies split terms and relevance ordering to searchExercises', async () => {
      await exerciseDb.searchExercises('lunge barbell', 'user-1', [], []);

      expect(mockClient.query).toHaveBeenCalled();
      const [sql, params] = mockClient.query.mock.calls[0];

      expect(params[0]).toBe('%lunge%');
      expect(params[1]).toBe('%barbell%');
      expect(params.slice(2, 6)).toEqual([
        'lunge barbell',
        'lunge barbell%',
        '(^|\\W)lunge barbell(\\W|$)',
        '%lunge barbell%',
      ]);
      expect(sql).toContain(
        'WHERE is_quick_exercise = FALSE AND unaccent(name) ILIKE unaccent($1) AND unaccent(name) ILIKE unaccent($2)'
      );
      expect(sql).toContain(
        'ORDER BY (CASE WHEN LOWER(unaccent(name)) = LOWER(unaccent($3::text)) THEN 0 WHEN unaccent(name) ILIKE unaccent($4::text) THEN 1 WHEN unaccent(name) ~* unaccent($5::text) THEN 2 WHEN unaccent(name) ILIKE unaccent($6::text) THEN 3 ELSE 4 END), name ASC'
      );
      expect(sql).toContain('LIMIT 50');
    });
  });

  describe('searchExercisesPaginated', () => {
    it('passes equipment filters as one bounded text[] parameter', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [{ count: 1 }] })
        .mockResolvedValueOnce({ rows: [] });
      const huge = Array.from({ length: 500 }, (_, index) => `eq-${index}`);

      await exerciseDb.searchExercisesPaginated(
        null,
        'user-1',
        huge,
        undefined,
        10,
        0
      );

      const [countSql, countParams] = mockClient.query.mock.calls[0];
      expect(countSql).toContain('equipment::jsonb ?| $1::text[]');
      // The tags, then the link match (no bar kind or machine counts as
      // these names) and whose links.
      expect(countParams).toEqual([huge.slice(0, 40), [], false, 'user-1']);

      const [selectSql, selectParams] = mockClient.query.mock.calls[1];
      expect(selectSql).toContain('equipment::jsonb ?| $1::text[]');
      expect(selectParams).toEqual([
        huge.slice(0, 40),
        [],
        false,
        'user-1',
        10,
        0,
      ]);
    });

    it('keeps both spellings of the 20 equipment names the AI search takes', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [{ count: 1 }] })
        .mockResolvedValueOnce({ rows: [] });
      const spellings = Array.from({ length: 20 }, (_, index) => [
        `Name ${index}`,
        `name ${index}`,
      ]).flat();

      await exerciseDb.searchExercisesPaginated(
        null,
        'user-1',
        spellings,
        undefined,
        10,
        0
      );

      expect(mockClient.query.mock.calls[0][1]).toEqual([
        spellings,
        [],
        false,
        'user-1',
      ]);
    });

    it('combines split search, counting, and paginated queries correctly', async () => {
      // Mock first query (COUNT) and second query (SELECT)
      mockClient.query
        .mockResolvedValueOnce({ rows: [{ count: 12 }] })
        .mockResolvedValueOnce({ rows: [] });

      const result = await exerciseDb.searchExercisesPaginated(
        'lunge barbell',
        'user-1',
        [],
        [],
        5,
        10
      );

      expect(mockClient.query).toHaveBeenCalledTimes(2);

      // Check COUNT query
      const [countSql, countParams] = mockClient.query.mock.calls[0];
      expect(countSql).toContain('SELECT COUNT(*)::int AS count');
      // Count query should only receive split terms for the where clauses
      expect(countParams).toEqual(['%lunge%', '%barbell%']);
      expect(countSql).toContain(
        'unaccent(name) ILIKE unaccent($1) AND unaccent(name) ILIKE unaccent($2)'
      );

      // Check SELECT query
      const [selectSql, selectParams] = mockClient.query.mock.calls[1];
      expect(selectSql).toContain(
        'ORDER BY (CASE WHEN LOWER(unaccent(name)) = LOWER(unaccent($3::text)) THEN 0 WHEN unaccent(name) ILIKE unaccent($4::text) THEN 1 WHEN unaccent(name) ~* unaccent($5::text) THEN 2 WHEN unaccent(name) ILIKE unaccent($6::text) THEN 3 ELSE 4 END), name ASC'
      );
      expect(selectSql).toContain('LIMIT $7 OFFSET $8');
      expect(selectParams).toEqual([
        '%lunge%',
        '%barbell%',
        'lunge barbell',
        'lunge barbell%',
        '(^|\\W)lunge barbell(\\W|$)',
        '%lunge barbell%',
        5,
        10,
      ]);

      expect(result.totalCount).toBe(12);
    });
  });
});
