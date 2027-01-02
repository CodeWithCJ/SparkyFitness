import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  SYNCED_SOURCE_TABLES,
  SYNCED_PROVIDER_TABLES,
  SYNCED_TABLE_COLUMNS,
  isUserOriginatedSource,
  deleteSyncedDataBySource,
  getSyncedSourceSummary,
} from '../models/syncedDataRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

describe('syncedDataRepository', () => {
  describe('SYNCED_TABLE_COLUMNS', () => {
    it('pairs every `source`-column table from SYNCED_SOURCE_TABLES with the column "source"', () => {
      for (const table of SYNCED_SOURCE_TABLES) {
        expect(SYNCED_TABLE_COLUMNS).toContainEqual([table, 'source']);
      }
    });

    it('pairs every telemetry table with the column "source_provider"', () => {
      for (const table of SYNCED_PROVIDER_TABLES) {
        expect(SYNCED_TABLE_COLUMNS).toContainEqual([table, 'source_provider']);
      }
    });

    it('includes the telemetry tables that previously survived a by-source delete', () => {
      // Regression guard: health_metric_samples (the consolidated replacement for
      // heart_rate_entries/hrv_entries/respiration_entries/spo2_entries) has no FK
      // to exercise/sleep entries at all -- linkage is an in-sample plain ID, not a
      // cascading FK -- and daily_health_metrics has no FK either. Both were
      // previously left orphaned when deleting a provider via the diary tables
      // alone. See PLAN/telemetry_redesign_phase_1_database.md Step 3.
      expect(SYNCED_PROVIDER_TABLES).toEqual(
        expect.arrayContaining([
          'health_metric_samples',
          'vitals_entries',
          'daily_health_metrics',
        ])
      );
    });

    it('includes fixed mornings in provider cleanup and source discovery', () => {
      expect(SYNCED_TABLE_COLUMNS).toContainEqual([
        'recovery_v4_morning_snapshots',
        "(snapshot ->> 'source')",
      ]);
    });

    it('does not include exercise_entry_gps_points/laps/hr_zones, which cascade from exercise_entries and carry no provenance column', () => {
      const allTables = SYNCED_TABLE_COLUMNS.map(([table]) => table);
      expect(allTables).not.toContain('exercise_entry_gps_points');
      expect(allTables).not.toContain('exercise_entry_laps');
      expect(allTables).not.toContain('exercise_entry_hr_zones');
    });
  });

  describe('getSyncedSourceSummary', () => {
    const mockQuery = vi.fn();
    const mockClient = { query: mockQuery, release: vi.fn() };

    beforeEach(() => {
      vi.clearAllMocks();
      (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
    });

    it('reports missing snapshot policies as an error instead of omitting sources', async () => {
      mockQuery.mockResolvedValue({ rows: [{ ready: false }] });
      await expect(getSyncedSourceSummary('user-1')).rejects.toThrow(
        'Morning Recovery database policies are not installed'
      );
      expect(mockQuery).toHaveBeenLastCalledWith('ROLLBACK');
    });

    it('reports the latest write per source across tables, merging case variants', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql === 'COMMIT') return { command: 'COMMIT' };
        if (sql.includes('pg_catalog.pg_policy'))
          return { rows: [{ ready: true }] };
        if (sql.includes('FROM sleep_entries')) {
          return {
            rows: [
              {
                source: 'HealthKit',
                count: 2,
                last_written_at: new Date('2026-12-09T06:00:00Z'),
              },
            ],
          };
        }
        if (sql.includes('FROM daily_health_metrics')) {
          return {
            rows: [
              {
                source: 'healthkit',
                count: 3,
                last_written_at: new Date('2026-12-10T07:30:00Z'),
              },
            ],
          };
        }
        return { rows: [] };
      });

      const summary = await getSyncedSourceSummary('user-1');

      expect(summary).toEqual([
        {
          source: 'HealthKit',
          totalCount: 5,
          byTable: { sleep_entries: 2, daily_health_metrics: 3 },
          lastWrittenAt: new Date('2026-12-10T07:30:00Z'),
        },
      ]);
    });

    it('reads created_at on tables without updated_at', async () => {
      mockQuery.mockImplementation(async (sql: string) => {
        if (sql === 'COMMIT') return { command: 'COMMIT' };
        return {
          rows: sql.includes('pg_catalog.pg_policy') ? [{ ready: true }] : [],
        };
      });

      await getSyncedSourceSummary('user-1');

      const sqlFor = (table: string) =>
        mockQuery.mock.calls
          .map(([sql]) => sql as string)
          .find((sql) => sql.split(/\s+/).join(' ').includes(`FROM ${table} `));
      expect(sqlFor('food_entries')).toContain('MAX(created_at)');
      expect(sqlFor('water_intake_entries')).toContain('MAX(created_at)');
      expect(sqlFor('exercise_entries')).toContain(
        'MAX(COALESCE(updated_at, created_at))'
      );
    });
  });

  describe('deleteSyncedDataBySource', () => {
    const mockQuery = vi.fn();
    const mockClient = {
      query: mockQuery,
      release: vi.fn(),
      getTransactionStatus: () => 'T',
    };

    beforeEach(() => {
      vi.clearAllMocks();
      (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
      mockQuery.mockImplementation(async (sql: string) => ({
        rows: sql.includes('pg_catalog.pg_policy') ? [{ ready: true }] : [],
        rowCount: 0,
      }));
    });

    it('deletes from every synced table using the correct column per table', async () => {
      await deleteSyncedDataBySource('user-1', 'garmin');

      for (const [table, column] of SYNCED_TABLE_COLUMNS) {
        expect(mockQuery).toHaveBeenCalledWith(
          `DELETE FROM ${table} WHERE user_id = $1 AND LOWER(${column}) = LOWER($2)`,
          ['user-1', 'garmin']
        );
      }
    });

    it('deletes the saved originals of trimmed activities before the entries', async () => {
      await deleteSyncedDataBySource('user-1', 'garmin');

      const statements = mockQuery.mock.calls.map(([sql]) => String(sql));
      const rules = statements.findIndex((sql) =>
        sql.includes('DELETE FROM exercise_entry_edits')
      );
      const entries = statements.findIndex((sql) =>
        sql.startsWith('DELETE FROM exercise_entries ')
      );
      expect(rules).toBeGreaterThan(-1);
      expect(rules).toBeLessThan(entries);
      expect(mockQuery.mock.calls[rules]?.[1]).toEqual(['user-1', 'garmin']);
    });

    it('rolls back before deleting provider data if snapshot policies are missing', async () => {
      mockQuery.mockResolvedValue({ rows: [{ ready: false }] });
      await expect(
        deleteSyncedDataBySource('user-1', 'garmin')
      ).rejects.toThrow('Morning Recovery database policies are not installed');
      expect(mockQuery.mock.calls.map(([sql]) => sql)).not.toContainEqual(
        expect.stringMatching(/^DELETE/)
      );
      expect(mockQuery).toHaveBeenLastCalledWith('ROLLBACK');
    });

    it('refuses to delete a user-originated source', async () => {
      await expect(
        deleteSyncedDataBySource('user-1', 'Manual')
      ).rejects.toThrow(/Refusing to bulk-delete/);
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  describe('isUserOriginatedSource', () => {
    it('is case-insensitive', () => {
      expect(isUserOriginatedSource('MANUAL')).toBe(true);
      expect(isUserOriginatedSource('Workout Preset')).toBe(true);
      expect(isUserOriginatedSource('garmin')).toBe(false);
    });
  });
});
