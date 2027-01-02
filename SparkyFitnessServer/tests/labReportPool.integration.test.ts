import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { withClient } from '../db/clientScope.js';
import {
  hasTestDatabase,
  useSingleClientPool,
} from './helpers/singleClientPool.js';
import {
  createLabReport,
  existingClinicalRequestIds,
} from '../models/labResultRepository.js';
import {
  getLabReport,
  listLabReports,
  updateLabReport,
} from '../models/labReportRepository.js';

describe.runIf(hasTestDatabase())(
  'lab report history on a single connection',
  () => {
    const db = useSingleClientPool();
    const identity = (targetUserId: string, actorUserId: string) =>
      withClient({ targetUserId, actorUserId }, async (client) => {
        const { rows } = await client.query(
          "SELECT pg_backend_pid() AS pid, current_setting('app.user_id') AS target, current_setting('app.authenticated_user_id') AS actor"
        );
        return rows[0];
      });

    it('hands off the same backend after reads, a stale revision and a successful edit', async () => {
      const user = randomUUID();
      const delegate = randomUUID();
      try {
        for (const id of [user, delegate]) {
          await db.query(
            'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true)',
            [id, id + '@example.test']
          );
        }
        await db.query(
          `INSERT INTO family_access(owner_user_id,family_user_id,family_email,access_permissions,is_active,status)
        VALUES($1,$2,$3,'{"can_view_reports":true}'::jsonb,true,'active')`,
          [user, delegate, delegate + '@example.test']
        );
        const results = [
          { marker_key: 'hdl', unit: 'mg/dL', value_numeric: 62 },
        ];
        const saved = await createLabReport(user, {
          entry_date: '2026-06-12',
          client_request_id: randomUUID(),
          results,
        });
        const id = saved.report.id;
        const { pid } = await identity(user, user);
        expect(
          await existingClinicalRequestIds(user, [randomUUID()], delegate)
        ).toEqual(new Set());
        await expect(
          existingClinicalRequestIds(user, ['invalid-uuid'], delegate)
        ).rejects.toMatchObject({ code: '22P02' });
        expect(await identity(user, user)).toEqual({
          pid,
          target: user,
          actor: user,
        });
        expect(
          await listLabReports(user, { offset: 0, limit: 5 }, delegate)
        ).toHaveLength(1);
        expect((await getLabReport(user, id, delegate))?.results).toEqual(
          saved.results
        );
        expect(await identity(user, delegate)).toEqual({
          pid,
          target: user,
          actor: delegate,
        });
        await expect(
          updateLabReport(user, id, { revision: 2, results })
        ).rejects.toMatchObject({ status: 409 });
        expect(await getLabReport(delegate, id)).toBeNull();
        expect(await identity(delegate, delegate)).toEqual({
          pid,
          target: delegate,
          actor: delegate,
        });
        expect(
          (await updateLabReport(user, id, { revision: 1, results }))?.report
            .revision
        ).toBe(2);
        expect(await identity(user, user)).toEqual({
          pid,
          target: user,
          actor: user,
        });
      } finally {
        await db.query('DELETE FROM public."user" WHERE id=ANY($1::uuid[])', [
          [user, delegate],
        ]);
      }
    });
  }
);
