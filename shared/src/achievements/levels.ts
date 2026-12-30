/** Level n starts at 60 * (n - 1)^2 XP: quick at first, years at the top. */
const XP_FACTOR = 60;
export const ACHIEVEMENT_MAX_LEVEL = 50;
/** After the last level, one star for every further 6,000 XP. */
export const ACHIEVEMENT_XP_PER_STAR = 6000;

export const ACHIEVEMENT_RANKS = [
  { id: 'spark', fromLevel: 1 },
  { id: 'ember', fromLevel: 10 },
  { id: 'flame', fromLevel: 20 },
  { id: 'blaze', fromLevel: 30 },
  { id: 'beacon', fromLevel: 40 },
  { id: 'lightning', fromLevel: 50 },
] as const;
export type AchievementRank = (typeof ACHIEVEMENT_RANKS)[number]['id'];

export function xpForLevel(level: number): number {
  const n = Math.min(Math.max(Math.trunc(level), 1), ACHIEVEMENT_MAX_LEVEL);
  return XP_FACTOR * (n - 1) ** 2;
}

export function achievementRankForLevel(level: number): AchievementRank {
  let rank: AchievementRank = 'spark';
  for (const r of ACHIEVEMENT_RANKS) if (level >= r.fromLevel) rank = r.id;
  return rank;
}

export interface AchievementLevel {
  level: number;
  rank: AchievementRank;
  /** Stars earned past the last level. */
  stars: number;
  /** Total XP at which this level (or star) started. */
  startXp: number;
  /** Total XP at which the next level (or star) starts. */
  nextXp: number;
}

export function achievementLevelForXp(totalXp: number): AchievementLevel {
  const xp = Number.isFinite(totalXp) ? Math.max(0, Math.floor(totalXp)) : 0;
  let level = Math.min(
    Math.floor(Math.sqrt(xp / XP_FACTOR)) + 1,
    ACHIEVEMENT_MAX_LEVEL
  );
  // The square root can land a hair off a boundary.
  if (level < ACHIEVEMENT_MAX_LEVEL && xp >= xpForLevel(level + 1)) level += 1;
  if (xp < xpForLevel(level)) level -= 1;
  const rank = achievementRankForLevel(level);
  if (level < ACHIEVEMENT_MAX_LEVEL) {
    return {
      level,
      rank,
      stars: 0,
      startXp: xpForLevel(level),
      nextXp: xpForLevel(level + 1),
    };
  }
  const top = xpForLevel(ACHIEVEMENT_MAX_LEVEL);
  const stars = Math.floor((xp - top) / ACHIEVEMENT_XP_PER_STAR);
  return {
    level,
    rank,
    stars,
    startXp: top + stars * ACHIEVEMENT_XP_PER_STAR,
    nextXp: top + (stars + 1) * ACHIEVEMENT_XP_PER_STAR,
  };
}
