import { tool } from 'ai';
import { log } from '../../config/logging.js';
import {
  achievementsEnabled,
  getEvents,
  getOverview,
} from '../../services/achievementService.js';
import { badgeName } from '../../services/achievementText.js';
import { ERRORS } from './errors.js';
import { formatSuccess } from './formatting.js';
import { GetAchievementsSchema } from './schemas/achievements.js';

const RECENT_BADGES = 20;

export function buildAchievementTools(userId: string) {
  return {
    sparky_get_achievements: tool({
      description:
        "The user's Achievements: level, total XP, today's XP and what gave it, this week's quests, the active-week streak, badges and limited-time events. Read-only: XP and badges are awarded by the server from logged data and cannot be given, changed or taken away. Missing a day never costs XP; never pressure the user to train, eat less or skip rest for points.",
      inputSchema: GetAchievementsSchema,
      execute: async () => {
        try {
          if (!(await achievementsEnabled()))
            return formatSuccess(
              { enabled: false, note: 'Turned off by the server admin.' },
              'Achievements'
            );
          const o = await getOverview(userId);
          const { events } = await getEvents(userId);
          return formatSuccess(
            {
              counting_since: o.start_day,
              level: o.level.level,
              rank: o.level.rank,
              stars: o.level.stars,
              total_xp: o.total_xp,
              xp_to_next: o.level.nextXp - o.total_xp,
              today: {
                xp: o.today.xp + o.today.quest_xp,
                from: o.today.parts.map((p) => ({ rule: p.rule, xp: p.xp })),
              },
              week: {
                active_days: o.week.active_days,
                quests: o.week.quests.map((q) => ({
                  quest: q.kind,
                  progress: q.progress,
                  target: q.target,
                  xp: q.xp,
                  done: q.completedOn !== null,
                })),
              },
              active_week_streak: o.streak.weeks,
              rest_week_passes: o.streak.passes,
              badge_count: o.badges.length,
              newest_badges: o.badges
                .slice(0, RECENT_BADGES)
                .map((b) => ({ name: badgeName(b), earned_on: b.earned_on })),
              events: events
                .filter((e) => e.state !== 'ended')
                .map((e) => ({
                  title: e.title,
                  state: e.state,
                  starts: e.starts,
                  ends: e.ends,
                  goal: e.goal,
                  target: e.target,
                  progress: e.progress,
                  earned: e.earned_on !== null,
                })),
            },
            'Achievements'
          );
        } catch (error) {
          log('error', '[Achievements Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
