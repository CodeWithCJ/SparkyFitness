import {
  buildSerumCurve,
  suggestNextSite,
  INJECTION_SITES,
  SITE_REST_DAYS,
  type RecentSiteUse,
  type SiteRotationResult,
} from '@workspace/shared';
import injectionRepository from '../models/injectionRepository.js';
import medicationRepository from '../models/medicationRepository.js';
import medicationDisplayPreferenceRepository from '../models/medicationDisplayPreferenceRepository.js';

interface InjectionRow {
  id: string;
  injected_at: string | Date;
  site: string | null;
  dose_mg: string | number | null;
}

function daysBetween(later: Date, earlier: Date): number {
  return (later.getTime() - earlier.getTime()) / (1000 * 60 * 60 * 24);
}

/** The modeled serum-level curve of a GLP-1 medication; see `buildSerumCurve`. */
async function getSerumCurve(
  userId: string,
  medicationId: string,
  opts: { fromDay?: number; toDay?: number; stepDays?: number } = {}
) {
  const med = await medicationRepository.getMedicationById(
    userId,
    medicationId
  );
  if (!med) {
    throw new Error('Medication not found');
  }
  const injections = (await injectionRepository.listInjections(userId, {
    medicationId,
    limit: 60,
  })) as InjectionRow[];
  return buildSerumCurve(med, injections, opts);
}

/**
 * Suggest the next injection site for a medication based on recent injection history,
 * flagging sites that are still resting (lipohypertrophy guidance).
 */
async function getSiteSuggestion(
  userId: string,
  medicationId: string
): Promise<
  SiteRotationResult & {
    sites: typeof INJECTION_SITES;
    restDays: number;
    activeSiteIds: string[] | null;
  }
> {
  const injections = (await injectionRepository.listInjections(userId, {
    medicationId,
    limit: 30,
  })) as InjectionRow[];

  const now = new Date();
  const recent: RecentSiteUse[] = injections
    .filter((i): i is InjectionRow & { site: string } => Boolean(i.site))
    .map((i) => ({
      siteId: i.site,
      daysAgo: daysBetween(now, new Date(i.injected_at)),
    }));

  // Honor the user's customized injection-site set/order (Settings → injection_sites pref).
  const prefs =
    await medicationDisplayPreferenceRepository.getMedicationDisplayPreferences(
      userId
    );
  const sitePref = prefs.find(
    (p: { view_group: string; visible_items: unknown }) =>
      p.view_group === 'injection_sites'
  );
  const activeSiteIds =
    Array.isArray(sitePref?.visible_items) && sitePref.visible_items.length
      ? (sitePref.visible_items as string[])
      : null;

  const result = suggestNextSite(recent, activeSiteIds ?? undefined);
  return {
    ...result,
    sites: INJECTION_SITES,
    restDays: SITE_REST_DAYS,
    activeSiteIds,
  };
}

export { getSerumCurve, getSiteSuggestion };
export default { getSerumCurve, getSiteSuggestion };
