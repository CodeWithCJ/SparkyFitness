import type { PoolClient } from 'pg';
import { v4 as uuidv4 } from 'uuid';
import { addDays } from '@workspace/shared';
import {
  atTime,
  DEMO_AI_SERVICE_NAME,
  insertRows,
  type SeedSqlValue,
} from './seedUtils.js';
import { demoSeedUuid } from './familySeedData.js';

/** Stable ID for the provider seeded into the demo sandbox, so cleanup removes only it. */
export function demoAiServiceId(userId: string): string {
  return demoSeedUuid(userId, 'ai-service', 'demo');
}

// ---------------------------------------------------------------------------
// Goals, onboarding targets and weekly goal mode
// ---------------------------------------------------------------------------

export async function insertGoalsAndOnboarding(
  client: PoolClient,
  userId: string,
  today: string
): Promise<void> {
  const now = new Date();
  await client.query(
    `UPDATE user_preferences
        SET goal_mode = 'weekly',
            goal_mode_weekly_change_kg = -0.25,
            updated_at = NOW()
      WHERE user_id = $1`,
    [userId]
  );

  // Keep any existing onboarding profile fields; only the goal weight and its
  // date belong to the sample set.
  await client.query(
    `INSERT INTO onboarding_data (
       id, user_id, target_weight, target_weight_date, target_weight_set_on,
       created_at
     )
     VALUES ($1, $2, 75, $3::date, $4::date, $5)
     ON CONFLICT (user_id) DO UPDATE SET
       target_weight = EXCLUDED.target_weight,
       target_weight_date = EXCLUDED.target_weight_date,
       target_weight_set_on = EXCLUDED.target_weight_set_on`,
    [uuidv4(), userId, addDays(today, 140), today, now]
  );

  await insertRows(
    client,
    'user_goals',
    [
      'id',
      'user_id',
      'goal_date',
      'calories',
      'protein',
      'carbs',
      'fat',
      'water_goal_ml',
      'target_exercise_calories_burned',
      'target_exercise_duration_minutes',
      'created_at',
      'updated_at',
    ],
    [[uuidv4(), userId, today, 2200, 150, 220, 65, 2500, 400, 45, now, now]]
  );
}

// ---------------------------------------------------------------------------
// Cycle history
// ---------------------------------------------------------------------------

export interface CycleSeed {
  id: string;
  startDate: string;
  endDate: string | null;
  periodLength: number;
  cycleLength: number | null;
  isExcluded: boolean;
  source: string;
}

export interface CycleDailySeed {
  id: string;
  day: string;
  flow: string;
  mucus: string | null;
  energy: number;
  libido: number;
  productUsage: Record<string, number>;
}

function daysBetween(start: string, end: string): number {
  return Math.round(
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
      86_400_000
  );
}

/** Five closed cycles plus the current one, with flow entries for each. */
export function buildCycleHistory(today: string): {
  cycles: CycleSeed[];
  dailyEntries: CycleDailySeed[];
} {
  const starts = [-157, -127, -97, -66, -36, -7];
  const periodLengths = [5, 5, 4, 5, 5, 5];
  const flows = ['medium', 'heavy', 'medium', 'light', 'spotting'];
  const cycles: CycleSeed[] = starts.map((offset, index) => {
    const startDate = addDays(today, offset);
    const isCurrent = index === starts.length - 1;
    const nextStart = isCurrent ? null : addDays(today, starts[index + 1]);
    return {
      id: uuidv4(),
      startDate,
      endDate: nextStart ? addDays(nextStart, -1) : null,
      periodLength: periodLengths[index],
      cycleLength: nextStart ? daysBetween(startDate, nextStart) : null,
      isExcluded: false,
      source: 'derived',
    };
  });

  const dailyEntries: CycleDailySeed[] = [];
  for (const cycle of cycles) {
    for (let dayIndex = 0; dayIndex < cycle.periodLength; dayIndex++) {
      const day = addDays(cycle.startDate, dayIndex);
      const products: Record<string, number> =
        dayIndex <= 1
          ? { pad: 2, tampon: 2 }
          : dayIndex === 2
            ? { tampon: 3 }
            : dayIndex === 3
              ? { pad: 2 }
              : { pad: 1 };
      dailyEntries.push({
        id: uuidv4(),
        day,
        flow: flows[Math.min(dayIndex, flows.length - 1)],
        mucus: dayIndex === cycle.periodLength - 1 ? 'creamy' : null,
        energy: dayIndex < 2 ? 3 : 4,
        libido: Math.min(5, 2 + dayIndex),
        productUsage: products,
      });
    }
  }
  // Observations after the current period ended.
  const currentStart = cycles[cycles.length - 1].startDate;
  const currentPeriodLength = cycles[cycles.length - 1].periodLength;
  const observations: {
    dayOffset: number;
    mucus: string;
    energy: number;
    libido: number;
  }[] = [
    { dayOffset: currentPeriodLength, mucus: 'creamy', energy: 4, libido: 3 },
    {
      dayOffset: currentPeriodLength + 1,
      mucus: 'watery',
      energy: 4,
      libido: 4,
    },
    {
      dayOffset: currentPeriodLength + 2,
      mucus: 'egg_white',
      energy: 5,
      libido: 5,
    },
  ];
  for (const observation of observations) {
    dailyEntries.push({
      id: uuidv4(),
      day: addDays(currentStart, observation.dayOffset),
      flow: 'none',
      mucus: observation.mucus,
      energy: observation.energy,
      libido: observation.libido,
      productUsage: {},
    });
  }
  return { cycles, dailyEntries };
}

// ---------------------------------------------------------------------------
// Journal entries
// ---------------------------------------------------------------------------

export interface JournalEntrySeed {
  id: string;
  day: string;
  entryTime: string;
  category: string;
  title: string;
  entryText: string;
  tags: string[];
  isDraft: boolean;
  createdAt: Date;
}

export function buildJournalEntries(today: string): JournalEntrySeed[] {
  const drafts: {
    daysAgo: number;
    entryTime: string;
    category: string;
    title: string;
    entryText: string;
    tags: string[];
  }[] = [
    {
      daysAgo: 0,
      entryTime: '21:15',
      category: 'reflection',
      title: 'A steady week of training',
      entryText: `This week felt balanced. I hit all three strength sessions and both easy runs, and my knee held up well.

Sleep has been more consistent too, usually around seven and a half hours. Going to keep the same bedtime this weekend.

One thing to improve: drink more water before the afternoon. I noticed a mild headache on Tuesday when I forgot.`,
      tags: ['training', 'sleep', 'reflection'],
    },
    {
      daysAgo: 3,
      entryTime: '07:40',
      category: 'win',
      title: 'New bench press personal record',
      entryText: `Bench press felt strong today. I added a little weight and still got all six reps on the top set.

My spotter said my bar path looked much straighter than a month ago. Progress is slow, but it is real.`,
      tags: ['strength', 'pr', 'win'],
    },
    {
      daysAgo: 7,
      entryTime: '20:30',
      category: 'gratitude',
      title: 'Grateful for slow Sunday mornings',
      entryText: `Sunday started with yoga and a long breakfast. I am grateful for a quieter pace today.

The afternoon walk in the park was the highlight. Clear sky and almost no wind.`,
      tags: ['gratitude', 'yoga', 'weekend'],
    },
    {
      daysAgo: 12,
      entryTime: '18:05',
      category: 'challenge',
      title: 'Tough week at work',
      entryText: `Work was intense this week and my stress score stayed high for a few days. I skipped one run because I was too tired.

Instead of feeling guilty, I am treating it as a recovery week. Back to the normal plan tomorrow.`,
      tags: ['work', 'stress', 'recovery'],
    },
    {
      daysAgo: 19,
      entryTime: '09:10',
      category: 'health',
      title: 'Blood test results are improving',
      entryText: `My latest blood draw came back better than the one before. LDL is still flagged high, and vitamin D is still low, but both are moving in the right direction.

I will keep taking vitamin D with breakfast and add more fatty fish to my weekly meals.`,
      tags: ['labs', 'health', 'nutrition'],
    },
    {
      daysAgo: 27,
      entryTime: '22:05',
      category: 'sleep',
      title: 'Learning what helps me sleep',
      entryText: `No espresso after 2 pm made a clear difference last night. I fell asleep faster and only woke up once.

I also put my phone away thirty minutes before bed. Small changes, better mornings.`,
      tags: ['sleep', 'habit', 'evening'],
    },
    {
      daysAgo: 35,
      entryTime: '12:20',
      category: 'food',
      title: 'Meal prep ideas for the week',
      entryText: `Prepped chicken and rice bowls for the first three days of the week.

Added a simple salad on the side for crunch and fibre. It kept me full through the afternoon and made lunch an easy decision.`,
      tags: ['food', 'meal-prep'],
    },
    {
      daysAgo: 44,
      entryTime: '17:30',
      category: 'mood',
      title: 'Noticing my mood patterns',
      entryText: `Logging my mood twice a day is showing a pattern: my best evenings follow a morning workout or a short walk outside.

When I skip both, I feel more irritable by dinner. I want to protect that morning routine.`,
      tags: ['mood', 'reflection', 'habit'],
    },
  ];
  return drafts.map((draft) => {
    const day = addDays(today, -draft.daysAgo);
    return {
      id: uuidv4(),
      day,
      entryTime: draft.entryTime,
      category: draft.category,
      title: draft.title,
      entryText: draft.entryText,
      tags: draft.tags,
      isDraft: false,
      createdAt: atTime(day, draft.entryTime),
    };
  });
}

// ---------------------------------------------------------------------------
// AI coach chat
// ---------------------------------------------------------------------------

export interface ChatMessageSeed {
  id: string;
  sessionId: string;
  messageType: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}

export function buildChatMessages(today: string): ChatMessageSeed[] {
  const sessionId = uuidv4();
  const yesterday = addDays(today, -1);
  const turns: {
    day: string;
    time: string;
    user: string;
    assistant: string;
  }[] = [
    {
      day: yesterday,
      time: '18:05',
      user: 'How has my training been going this month?',
      assistant:
        'You have been very consistent this month: three strength sessions most weeks, plus easy, tempo and long runs. Your resting heart rate is trending down and your VO2 max is up about 3 points. Keep the easy runs easy so the hard days stay productive.',
    },
    {
      day: yesterday,
      time: '18:12',
      user: 'What should I focus on for the next two weeks?',
      assistant:
        'Two things stand out: sleep consistency and hydration. Your sleep score is usually in the low 80s, but the shorter nights line up with higher stress days. Aim for a 10:30 pm wind-down and about 2.5 L of water on training days. For food, your protein is solid; add a vitamin-D rich meal a couple of times a week.',
    },
    {
      day: today,
      time: '07:35',
      user: 'Can you suggest a quick breakfast before morning workouts?',
      assistant:
        'Try Greek yogurt with honey and a handful of oats, or oatmeal with blueberries and a spoon of almond butter. Both are around 400-500 kcal, quick to digest, and give you carbs plus protein for a 7 am session.',
    },
  ];
  const messages: ChatMessageSeed[] = [];
  for (const turn of turns) {
    const userAt = atTime(turn.day, turn.time);
    messages.push({
      id: uuidv4(),
      sessionId,
      messageType: 'user',
      content: turn.user,
      createdAt: userAt,
    });
    messages.push({
      id: uuidv4(),
      sessionId,
      messageType: 'assistant',
      content: turn.assistant,
      createdAt: new Date(userAt.getTime() + 25_000),
    });
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Database inserts
// ---------------------------------------------------------------------------

export async function insertLifestyleSeedData(
  client: PoolClient,
  userId: string,
  today: string,
  seedDemoAiService: boolean = false
): Promise<void> {
  const now = new Date();

  await client.query(
    `INSERT INTO cycle_settings (
       id, user_id, enabled, mode, avg_cycle_length_override, avg_period_length_override,
       luteal_phase_length, birth_control_method, conditions, show_fertile_window,
       preferred_products, dismissed_prompts, terminology, discreet_mode, onboarded_at, created_at, updated_at
     )
     VALUES (
       gen_random_uuid(), $1, true, 'standard', 28, 5, 14, 'none', '{}', true,
       '{pad,tampon}', '{}', 'default', false, NOW(), NOW(), NOW()
     )`,
    [userId]
  );

  const { cycles, dailyEntries } = buildCycleHistory(today);
  await insertRows(
    client,
    'cycles',
    [
      'id',
      'user_id',
      'start_date',
      'end_date',
      'period_length',
      'cycle_length',
      'is_excluded',
      'source',
      'created_at',
      'updated_at',
    ],
    cycles.map((cycle): SeedSqlValue[] => [
      cycle.id,
      userId,
      cycle.startDate,
      cycle.endDate,
      cycle.periodLength,
      cycle.cycleLength,
      cycle.isExcluded,
      cycle.source,
      now,
      now,
    ])
  );

  await insertRows(
    client,
    'cycle_daily_entries',
    [
      'id',
      'user_id',
      'entry_date',
      'flow_level',
      'product_usage',
      'cervical_mucus',
      'energy',
      'libido',
      'notes',
      'custom_fields',
      'created_at',
      'updated_at',
    ],
    dailyEntries.map((entry): SeedSqlValue[] => [
      entry.id,
      userId,
      entry.day,
      entry.flow,
      JSON.stringify(entry.productUsage),
      entry.mucus,
      entry.energy,
      entry.libido,
      'Tracked via SparkyFitness Cycle Hub',
      '{}',
      now,
      now,
    ]),
    {
      casts: [
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
        null,
        null,
        '::jsonb',
        null,
        null,
      ],
    }
  );

  const journalEntries = buildJournalEntries(today);
  await insertRows(
    client,
    'journal_entries',
    [
      'id',
      'user_id',
      'entry_date',
      'entry_time',
      'category',
      'title',
      'entry_text',
      'tags',
      'is_draft',
      'created_at',
      'updated_at',
    ],
    journalEntries.map((entry): SeedSqlValue[] => [
      entry.id,
      userId,
      entry.day,
      entry.entryTime,
      entry.category,
      entry.title,
      entry.entryText,
      entry.tags,
      entry.isDraft,
      entry.createdAt,
      now,
    ])
  );

  const chatMessages = buildChatMessages(today);
  await insertRows(
    client,
    'sparky_chat_history',
    [
      'id',
      'user_id',
      'session_id',
      'message_type',
      'content',
      'metadata',
      'parts',
      'created_at',
    ],
    chatMessages.map((message): SeedSqlValue[] => [
      message.id,
      userId,
      message.sessionId,
      message.messageType,
      message.content,
      JSON.stringify({ account_user_id: userId }),
      JSON.stringify([{ type: 'text', text: message.content }]),
      message.createdAt,
    ]),
    {
      casts: [null, null, null, null, null, '::jsonb', '::jsonb', null],
    }
  );

  // Only the demo sandbox gets a provider, and only when no active private
  // provider or global default already resolves. Ordinary accounts keep their
  // AI settings untouched. The resolver falls back to an active private row,
  // so no user_preferences pointer is needed.
  if (seedDemoAiService) {
    await client.query(
      `INSERT INTO ai_service_settings (
         id, user_id, service_type, service_name, custom_url, is_active, is_public,
         system_prompt, model_name, created_at, updated_at
       )
       SELECT $1, $2, 'openai', $3, NULL, true, false, $4, 'gpt-4o-mini', NOW(), NOW()
        WHERE NOT EXISTS (
          SELECT 1 FROM ai_service_settings
           WHERE is_active = true
             AND ((is_public = false AND user_id = $2) OR is_public = true)
        )
        AND NOT EXISTS (
          SELECT 1
            FROM user_preferences up
            JOIN ai_service_settings selected
              ON selected.id = up.active_ai_service_id
             AND selected.is_active = true
           WHERE up.user_id = $2
        )`,
      [
        demoAiServiceId(userId),
        userId,
        DEMO_AI_SERVICE_NAME,
        'You are Sparky, a helpful fitness and nutrition coach.',
      ]
    );
  }
}
