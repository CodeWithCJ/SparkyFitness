/** The admin's side of Social: the report queue and the server's settings. */
import type { SocialAdminSettings } from '@workspace/shared';
import { getSystemClient } from '../../db/poolManager.js';
import * as socialRepository from '../../models/socialRepository.js';
import { notFound } from './socialError.js';

export async function listReports(status: 'open' | 'resolved' | 'dismissed') {
  const client = await getSystemClient();
  try {
    const { rows } = await client.query(
      `SELECT r.id, r.reason, r.details, r.content_excerpt, r.status,
              r.post_id, r.comment_id, r.created_at, r.resolved_at,
              reporter.handle AS reporter_handle,
              r.target_user_id, target.handle AS target_handle,
              target.display_name AS target_name
         FROM public.social_reports r
         LEFT JOIN public.social_profiles reporter ON reporter.user_id = r.reporter_id
         LEFT JOIN public.social_profiles target ON target.user_id = r.target_user_id
        WHERE r.status = $1
        ORDER BY r.created_at DESC
        LIMIT 200`,
      [status]
    );
    return rows;
  } finally {
    client.release();
  }
}

export async function resolveReport(
  adminId: string,
  reportId: string,
  status: 'resolved' | 'dismissed',
  hideContent: boolean
): Promise<void> {
  const client = await getSystemClient();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `UPDATE public.social_reports
          SET status = $2, resolved_by = $3, resolved_at = now()
        WHERE id = $1 RETURNING post_id, comment_id`,
      [reportId, status, adminId]
    );
    if (!rows[0]) throw notFound('Report');
    if (hideContent) {
      if (rows[0].comment_id) {
        await client.query(
          'UPDATE public.social_comments SET hidden_at = now() WHERE id = $1',
          [rows[0].comment_id]
        );
      } else if (rows[0].post_id) {
        await client.query(
          'UPDATE public.social_posts SET hidden_at = now() WHERE id = $1',
          [rows[0].post_id]
        );
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function getAdminSettings(): Promise<SocialAdminSettings> {
  return socialRepository.getSettings();
}

export const saveAdminSettings = (settings: SocialAdminSettings) =>
  socialRepository.saveSettings(settings);
