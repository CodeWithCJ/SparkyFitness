import {
  Award,
  CalendarCheck,
  Dumbbell,
  Flag,
  Flower2,
  Footprints,
  Gift,
  Handshake,
  Heart,
  Leaf,
  ListChecks,
  Medal,
  Moon,
  Mountain,
  NotebookPen,
  Route,
  Shapes,
  Snowflake,
  Sparkles,
  Star,
  Sun,
  Timer,
  Trophy,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import {
  ACHIEVEMENT_BADGE_SHAPE,
  ACHIEVEMENT_BADGE_TIERS,
  ACHIEVEMENT_SINGLE_COLOR,
  ACHIEVEMENT_TIER_COLORS,
  AWARD_EVENT_COLOR_HEX,
  achievementTierName,
  type AchievementBadgeId,
  type AwardBadgeEvent,
  type AwardEventIcon,
} from '@workspace/shared';
import { cn } from '@/lib/utils';

const BADGE_ICONS: Record<AchievementBadgeId, LucideIcon> = {
  workouts: Dumbbell,
  distance: Route,
  active_weeks: CalendarCheck,
  well_rested: Moon,
  days_logged: NotebookPen,
  records: Trophy,
  variety: Shapes,
  challenges: Flag,
  races: Timer,
  first_half_marathon: Route,
  first_marathon: Trophy,
  first_workout: Medal,
  first_step_goal: Footprints,
  first_quest: ListChecks,
  perfect_week: Star,
  comeback: Undo2,
  early_supporter: Handshake,
};

const EVENT_ICONS: Record<AwardEventIcon, LucideIcon> = {
  star: Star,
  gift: Gift,
  sparkles: Sparkles,
  snowflake: Snowflake,
  sun: Sun,
  flower: Flower2,
  leaf: Leaf,
  heart: Heart,
  trophy: Trophy,
  medal: Medal,
  mountain: Mountain,
  footprints: Footprints,
};

interface BadgeArtProps {
  badge: string;
  tier: number;
  event?: AwardBadgeEvent | null;
  /** Not earned: an outline in the page's own grey. */
  locked?: boolean;
  className?: string;
}

/** A badge's picture. Its name is always written next to it. */
export const BadgeArt = ({
  badge,
  tier,
  event,
  locked = false,
  className,
}: BadgeArtProps) => {
  const Icon = event
    ? EVENT_ICONS[event.icon]
    : ((BADGE_ICONS as Partial<Record<string, LucideIcon>>)[badge] ?? Award);
  const color = event
    ? AWARD_EVENT_COLOR_HEX[event.color]
    : badge in ACHIEVEMENT_BADGE_TIERS
      ? ACHIEVEMENT_TIER_COLORS[achievementTierName(tier)]
      : ACHIEVEMENT_SINGLE_COLOR;
  return (
    <span
      className={cn(
        'relative inline-block h-20 w-[4.6rem] shrink-0',
        className
      )}
      aria-hidden
    >
      <svg viewBox="0 0 100 108" className="h-full w-full">
        <path
          d={ACHIEVEMENT_BADGE_SHAPE}
          className={locked ? 'fill-muted stroke-border' : undefined}
          fill={locked ? undefined : color}
          strokeWidth={locked ? 2 : 0}
        />
        {!locked && (
          <path
            d={ACHIEVEMENT_BADGE_SHAPE}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.45}
            strokeWidth={3}
            transform="translate(9 9.7) scale(.82)"
          />
        )}
      </svg>
      <Icon
        className={cn(
          'absolute inset-0 m-auto h-2/5 w-2/5',
          locked ? 'text-muted-foreground' : 'text-white'
        )}
      />
    </span>
  );
};
