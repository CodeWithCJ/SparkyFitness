import { describe, expect, it } from 'vitest';
import {
  buildEscalationPrepareStep,
  categoriesWithoutClassifier,
  classifyByKeywords,
  getSystemPrompt,
  hasImageParts,
  followUpCategories,
  fullToolCategories,
  heldBackChatTools,
  lastStepAnswers,
  looksLikeMealList,
  mealListCategories,
  SMALL_TALK,
  toolOutputSize,
} from '../services/chatService.js';
import { buildChatToolSurface } from '../ai/tools/index.js';

describe('classifyByKeywords', () => {
  it('matches multiple categories on one message (food + reports)', () => {
    // Regression case: "ate" used to short-circuit on `food` alone and skip
    // the LLM fallback entirely, so the reports/summary intent was dropped.
    // The reports rule now stems "summarize", so both fire from keywords.
    const result = classifyByKeywords('summarize what I ate and did yesterday');
    expect(result).toEqual(expect.arrayContaining(['food', 'reports']));
  });

  it('sends a Bristol type to checkin, where bowel logging lives', () => {
    expect(classifyByKeywords('log Bristol type 4 after breakfast')).toContain(
      'checkin'
    );
  });

  it('stems weigh/weighing/weighed to checkin', () => {
    expect(classifyByKeywords('I am weighing myself now')).toContain('checkin');
    expect(classifyByKeywords('I weighed in this morning')).toContain(
      'checkin'
    );
  });

  it('stems summarize/summarise/recap to reports', () => {
    expect(classifyByKeywords('can you recap my week')).toContain('reports');
    expect(classifyByKeywords('please summarise my progress')).toContain(
      'reports'
    );
  });

  it('sends correlation questions to reports (sparky_compare_metrics)', () => {
    expect(
      classifyByKeywords('is there a correlation between caffeine and focus')
    ).toContain('reports');
    expect(classifyByKeywords('does alcohol correlate with my HRV')).toContain(
      'reports'
    );
  });

  it.each([
    'Does coffee affect my sleep?',
    'what impact does alcohol have on my HRV',
    'effect of late meals and their effects on sleep',
    'is my mood better when I exercise?',
    'do I sleep worse after drinking wine',
  ])('sends "%s" to reports (sparky_compare_metrics)', (message) => {
    expect(classifyByKeywords(message)).toContain('reports');
  });

  it('does not load reports for plain logging that mentions the same things', () => {
    expect(classifyByKeywords('I had a coffee')).not.toContain('reports');
    expect(classifyByKeywords('I slept 7 hours')).not.toContain('reports');
  });

  it('sends streak questions to coaching (sparky_get_logging_streak)', () => {
    expect(classifyByKeywords('Show my logging streak')).toContain('coaching');
  });

  it('sends blood alcohol questions to food (sparky_get_blood_alcohol)', () => {
    expect(classifyByKeywords('how drunk am I right now')).toContain('food');
    expect(classifyByKeywords('what is my BAC')).toContain('food');
    expect(classifyByKeywords('how intoxicated am I')).toContain('food');
  });

  it('matches new exercise synonyms (swim/bike/yoga)', () => {
    expect(classifyByKeywords('went swimming today')).toContain('exercise');
    expect(classifyByKeywords('did a bike ride')).toContain('exercise');
    expect(classifyByKeywords('finished a yoga session')).toContain('exercise');
  });

  it('routes training-review phrasing to exercise', () => {
    expect(classifyByKeywords('how is my training going?')).toContain(
      'exercise'
    );
    expect(classifyByKeywords('my bench has plateaued')).toContain('exercise');
    expect(classifyByKeywords('has my squat stalled?')).toContain('exercise');
  });

  it('routes a multi-week plan request to exercise', () => {
    expect(classifyByKeywords('Write me a 6-week hill plan')).toContain(
      'exercise'
    );
  });

  it('adds the training-review guidance only when exercise is active', () => {
    const withExercise = getSystemPrompt('UTC', '', 'full', ['exercise']);
    expect(withExercise).toContain('training_review');
    expect(withExercise).toContain('run_review');
    expect(getSystemPrompt('UTC', '', 'full', ['food'])).not.toContain(
      'training_review'
    );
    expect(getSystemPrompt('UTC', '', 'core', ['exercise'])).not.toContain(
      'training_review'
    );
  });

  it('adds the calorie-target guidance with the coaching category on the full profile', () => {
    expect(getSystemPrompt('UTC', '', 'full', ['coaching'])).toContain(
      '## CALORIE TARGET REVIEWS'
    );
    expect(getSystemPrompt('UTC', '', 'full', ['food'])).not.toContain(
      '## CALORIE TARGET REVIEWS'
    );
    expect(getSystemPrompt('UTC', '', 'core', ['coaching'])).not.toContain(
      '## CALORIE TARGET REVIEWS'
    );
    expect(classifyByKeywords('can you recalibrate my targets?')).toContain(
      'coaching'
    );
  });

  it('matches the new coaching keyword rule', () => {
    expect(classifyByKeywords('any tips for staying motivated')).toContain(
      'coaching'
    );
  });

  it('matches the new vision keyword rule for label/photo language', () => {
    expect(classifyByKeywords('can you scan this label')).toContain('vision');
  });

  it('routes a meal described in words to vision and food tools', () => {
    expect(
      classifyByKeywords(
        'Estimate this meal for lunch: 2 eggs scrambled with butter, 1 slice of toast'
      )
    ).toEqual(expect.arrayContaining(['food', 'vision']));
    expect(classifyByKeywords('describe my breakfast')).toContain('vision');
  });

  it('returns an empty array when nothing matches', () => {
    expect(classifyByKeywords('hello there, how are you?')).toEqual([]);
  });

  it('does not false-positive exercise on unrelated "ran" usage', () => {
    // Documented tradeoff: moderate keyword lists trade some precision for
    // recall. This case is expected to still match (run stem is high-value)
    // — asserted here so a future edit doesn't silently change the tradeoff.
    expect(classifyByKeywords('I ran out of milk')).toContain('exercise');
  });
});

describe('hasImageParts', () => {
  it('returns true for image part type', () => {
    expect(
      hasImageParts({
        role: 'user',
        parts: [{ type: 'image', image: 'data:image/png;base64,abc' }],
      })
    ).toBe(true);
  });

  it('returns true for image_url part type', () => {
    expect(
      hasImageParts({
        role: 'user',
        parts: [
          {
            type: 'image_url',
            image_url: { url: 'https://example.com/a.jpg' },
          },
        ],
      })
    ).toBe(true);
  });

  it('returns true for file part with image mediaType or mimeType (web chat attachment)', () => {
    expect(
      hasImageParts({
        role: 'user',
        parts: [
          { type: 'text', text: 'i had this breakfast' },
          {
            type: 'file',
            mediaType: 'image/jpeg',
            url: 'data:image/jpeg;base64,...',
          },
        ],
      })
    ).toBe(true);

    expect(
      hasImageParts({
        role: 'user',
        parts: [
          {
            type: 'file',
            mimeType: 'image/png',
            url: 'https://example.com/photo.png',
          },
        ],
      })
    ).toBe(true);
  });

  it('returns true for file part with data:image URL even if mimeType is missing', () => {
    expect(
      hasImageParts({
        role: 'user',
        parts: [{ type: 'file', url: 'data:image/webp;base64,123' }],
      })
    ).toBe(true);
  });

  it('returns false for text-only messages or non-image files', () => {
    expect(
      hasImageParts({
        role: 'user',
        content: 'i had this breakfast',
      })
    ).toBe(false);

    expect(
      hasImageParts({
        role: 'user',
        parts: [
          { type: 'text', text: 'hello' },
          {
            type: 'file',
            mediaType: 'application/pdf',
            url: 'data:application/pdf;base64,...',
          },
        ],
      })
    ).toBe(false);
  });
});

describe('getSystemPrompt diary-editing guidance', () => {
  it.each(['core', 'full'] as const)(
    'teaches name-based update_entry/delete_entry in the %s food prompt',
    (profile) => {
      const prompt = getSystemPrompt('UTC', 'None', profile, ['food']);
      expect(prompt).toContain('delete_entry');
      expect(prompt).toContain('update_entry');
      expect(prompt).toMatch(/name is enough/i);
    }
  );
});

describe('getSystemPrompt dormant-domain listing', () => {
  it('omits the dormant-domains section when the full category set is active', () => {
    const prompt = getSystemPrompt('UTC', 'None', 'full', [
      'food',
      'exercise',
      'checkin',
      'goals',
      'reports',
      'coaching',
      'vision',
      'profile',
      'medications',
      'allergens',
      'favorites',
      'meal_plans',
      'custom_nutrients',
      'water_containers',
      'workout_plans',
      'exercise_stats',
      'sleep_science',
      'integrations',
      'synced_data',
      'progress_photos',
      'dashboard',
      'barcode',
    ]);
    expect(prompt).not.toContain('sparky_enable_tools');
  });

  it('lists dormant domains and mentions the escalation tool in auto mode (allowEscalation=true)', () => {
    const prompt = getSystemPrompt('UTC', 'None', 'full', ['food'], true);
    expect(prompt).toContain('sparky_enable_tools');
    expect(prompt).toMatch(/Not loaded now: exercise, /);
    expect(prompt).not.toMatch(/Not loaded now:.*\bfood\b/);
  });

  it('directs the user to the tool selector in strict mode (allowEscalation=false)', () => {
    const prompt = getSystemPrompt('UTC', 'None', 'full', ['food'], false);
    // Strict mode names the dormant domains but must not offer self-escalation.
    expect(prompt).toContain('Restricted tool set');
    expect(prompt).toContain('tool selector');
    expect(prompt).toContain('exercise:');
    expect(prompt).not.toContain('sparky_enable_tools');
  });

  it('sends a described meal to the Meal Card only on the streaming path', () => {
    const rule = 'A described meal goes to the Meal Card';
    const visionRule = 'sparky_estimate_meal_description';
    expect(getSystemPrompt('UTC', 'None', 'full', ['food'])).not.toContain(
      rule
    );
    expect(
      getSystemPrompt('UTC', 'None', 'full', ['food'], true, true)
    ).toContain(rule);
    expect(
      getSystemPrompt('UTC', 'None', 'core', ['food'], true, true)
    ).not.toContain(rule);
    // The described-meal instruction for the vision prompt is streaming-only
    // too, and must not leak into the photo-only prompt.
    expect(
      getSystemPrompt('UTC', 'None', 'full', ['food', 'vision'])
    ).not.toContain(visionRule);
    expect(getSystemPrompt('UTC', 'None', 'full', ['vision'])).not.toContain(
      visionRule
    );
    const streamingBoth = getSystemPrompt(
      'UTC',
      'None',
      'full',
      ['food', 'vision'],
      true,
      true
    );
    // With food loaded, its meal-card rule is the only owner of the threshold;
    // the vision-only fragment must not repeat a different rule.
    expect(streamingBoth).toContain(rule);
    expect(streamingBoth).toContain("'sparky_analyze_food_image'");
    expect(streamingBoth).not.toContain('DESCRIBED MEALS (NO PHOTO)');
    const streamingVision = getSystemPrompt(
      'UTC',
      'None',
      'full',
      ['vision'],
      true,
      true
    );
    expect(streamingVision).toContain(visionRule);
    expect(streamingVision).toContain("'sparky_analyze_food_image'");
    expect(
      getSystemPrompt('UTC', 'None', 'core', ['vision'], true, true)
    ).not.toContain(visionRule);
  });
});

describe('buildEscalationPrepareStep', () => {
  const toolNamesByCategory = {
    food: ['sparky_manage_food'],
    exercise: ['sparky_manage_exercise', 'sparky_search_exercises'],
    checkin: ['sparky_manage_checkin'],
    goals: ['sparky_manage_goals'],
    reports: ['sparky_get_report'],
    coaching: ['sparky_generate_coaching_plan'],
    vision: ['sparky_analyze_food_image'],
    profile: ['sparky_manage_profile'],
    medications: ['sparky_manage_medications'],
    allergens: ['sparky_manage_allergens'],
    favorites: ['sparky_manage_favorites'],
    meal_plans: ['sparky_manage_meal_plans'],
    custom_nutrients: ['sparky_manage_custom_nutrients'],
    water_containers: ['sparky_manage_water_containers'],
    workout_plans: ['sparky_manage_workout_plans'],
    exercise_stats: ['sparky_get_exercise_stats'],
    sleep_science: ['sparky_get_sleep_science'],
    integrations: ['sparky_get_integrations'],
    synced_data: ['sparky_get_synced_data'],
    progress_photos: ['sparky_manage_progress_photos'],
    dashboard: ['sparky_get_day_status'],
    barcode: ['sparky_get_barcode'],
  };
  const base = ['sparky_manage_food', 'sparky_enable_tools'];

  it('returns no override when no prior step called sparky_enable_tools', () => {
    const prepareStep = buildEscalationPrepareStep(toolNamesByCategory, base);
    expect(prepareStep({ steps: [] })).toEqual({});
    expect(
      prepareStep({
        steps: [{ toolCalls: [{ toolName: 'sparky_manage_food' }] }],
      })
    ).toEqual({});
  });

  it('widens activeTools to include a requested category on top of the base set', () => {
    const prepareStep = buildEscalationPrepareStep(toolNamesByCategory, base);
    const result = prepareStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'sparky_enable_tools',
              input: { categories: ['exercise'] },
            },
          ],
        },
      ],
    });
    expect(result.activeTools).toEqual(
      expect.arrayContaining([
        ...base,
        'sparky_manage_exercise',
        'sparky_search_exercises',
      ])
    );
  });

  it('ignores unknown category slugs in the escalation request', () => {
    const prepareStep = buildEscalationPrepareStep(toolNamesByCategory, base);
    const result = prepareStep({
      steps: [
        {
          toolCalls: [
            {
              toolName: 'sparky_enable_tools',
              input: { categories: ['bogus'] },
            },
          ],
        },
      ],
    });
    // No valid slug requested -> no override.
    expect(result).toEqual({});
  });
});

describe('heldBackChatTools', () => {
  const user = (content: string) => ({ role: 'user', content });

  const ALL_HELD = [
    'sparky_food_assistant_state',
    'sparky_get_caffeine_kinetics',
    'sparky_get_blood_alcohol',
    'sparky_manage_favorites',
    'sparky_manage_water_containers',
    'sparky_manage_custom_nutrients',
    'sparky_manage_meal_plans',
    'sparky_get_food_usage',
    'sparky_manage_workout_plans',
    'sparky_manage_workout_splits',
    'sparky_manage_run_program',
    'sparky_plan_season',
    'sparky_plan_training_week',
    'sparky_manage_symptoms',
  ];

  it.each([
    'I eat 2 eggs, 1 spoon olive oil and 50gr bread.',
    'Log 3 sets of 10 squats at 60 kg',
    'I ran 30 minutes this morning',
  ])('holds back the on-demand tools for plain logging: %s', (text) => {
    expect(heldBackChatTools([user(text)])).toEqual(ALL_HELD);
  });

  it.each([
    ['add banana to my favourites', 'sparky_manage_favorites'],
    ['add a 750 ml water bottle', 'sparky_manage_water_containers'],
    ['track magnesium as a custom nutrient', 'sparky_manage_custom_nutrients'],
    ['show my meal plans', 'sparky_manage_meal_plans'],
    ['what do I eat most often?', 'sparky_get_food_usage'],
    ['what is my next workout?', 'sparky_manage_workout_plans'],
    ['suggest a push/pull/legs split', 'sparky_manage_workout_splits'],
    ['start the beginner 5K', 'sparky_manage_run_program'],
    ['I have a half marathon in May', 'sparky_plan_season'],
    ['better days for my training plan', 'sparky_plan_training_week'],
    ['Should I add weight on bench press?', 'sparky_manage_workout_plans'],
    ['Am I ready to lift heavier on squats?', 'sparky_manage_workout_plans'],
    ['What should I train today?', 'sparky_manage_workout_plans'],
    [
      'Do my running and lifting days fit together?',
      'sparky_plan_training_week',
    ],
    ['Am I ready for a longer run?', 'sparky_manage_run_program'],
    ['What is my training this week?', 'sparky_plan_training_week'],
    ['Show this week\u0027s training', 'sparky_plan_training_week'],
    ['Show this week\u2019s training', 'sparky_plan_training_week'],
    ['Write me a 6-week hill plan', 'sparky_manage_run_program'],
    ['I missed my run yesterday', 'sparky_manage_run_program'],
    ['move my long run to Sunday', 'sparky_manage_run_program'],
  ])('sends the tool when asked: %s', (text, name) => {
    expect(heldBackChatTools([user(text)])).not.toContain(name);
  });

  it.each([
    'I weigh 82.4 kg today',
    'I slept from 11 pm to 6:30 am',
    'Start a 16 hour fast now',
    'what was my mood this week?',
  ])('holds back the symptoms tool for a plain check-in: %s', (text) => {
    expect(heldBackChatTools([user(text)])).toContain('sparky_manage_symptoms');
  });

  it.each([
    'I have a headache, 6 out of 10',
    'slept badly, my head hurts',
    'I threw up after lunch',
    'weigh 82 kg and everything is spinning',
    'I can barely move my neck',
    'my heart is racing since the coffee',
    'My period started today',
    // No known word, or another language: never held back.
    'my knee is killing me',
    'Me duele la cabeza',
  ])('sends the symptoms tool when it may be needed: %s', (text) => {
    expect(heldBackChatTools([user(text)])).not.toContain(
      'sparky_manage_symptoms'
    );
    expect(
      heldBackChatTools([user(text), user('I weigh 82 kg')])
    ).not.toContain('sparky_manage_symptoms');
  });

  it('never holds back allergens, which can be described without a keyword', () => {
    expect(
      heldBackChatTools([user('Peanuts make my throat swell')])
    ).not.toContain('sparky_manage_allergens');
  });

  it('names only tools that exist', () => {
    const { tools } = buildChatToolSurface('held-back', 'UTC');
    expect(ALL_HELD.filter((name) => !(name in tools))).toEqual([]);
  });

  it('keeps a tool once any user message in the chat asks for it', () => {
    expect(
      heldBackChatTools([user('plan my meals for the week'), user('ok')])
    ).not.toContain('sparky_food_assistant_state');
    expect(
      heldBackChatTools([user('how much caffeine is left before bedtime?')])
    ).not.toContain('sparky_get_caffeine_kinetics');
    expect(
      heldBackChatTools([user('how much alcohol is in my blood right now?')])
    ).not.toContain('sparky_get_blood_alcohol');
    expect(
      heldBackChatTools([user('Estimate my intoxication after drinking')])
    ).not.toContain('sparky_get_blood_alcohol');
  });

  it('keeps the task tool for an edit across several diary entries', () => {
    expect(
      heldBackChatTools([
        user("Update yesterday's breakfast and dinner entries"),
      ])
    ).not.toContain('sparky_food_assistant_state');
  });

  it('keeps a tool an earlier step already called', () => {
    expect(
      heldBackChatTools([
        user('yes'),
        {
          role: 'assistant',
          parts: [{ type: 'tool-sparky_get_caffeine_kinetics' }],
        },
        user('ok thanks'),
      ])
    ).toEqual(
      ALL_HELD.filter((name) => name !== 'sparky_get_caffeine_kinetics')
    );
  });
});

describe('mealListCategories (#1703)', () => {
  const issueExample =
    'half a grilled chicken breast, a handful of mixed greens, a slice of cheddar cheese, one small Roma tomato, one jalape\u00f1o';

  it('reads a list of three or more foods as a described meal', () => {
    expect(looksLikeMealList(issueExample)).toBe(true);
    expect(looksLikeMealList('rice, dal and curd')).toBe(true);
    expect(
      looksLikeMealList('I had rice, dal and curd. Tell me the calories.')
    ).toBe(true);
    expect(
      looksLikeMealList('rice, dal and curd, what does that add up to?')
    ).toBe(true);
    expect(looksLikeMealList('2 eggs and a banana')).toBe(false);
    expect(looksLikeMealList('log a banana')).toBe(false);
  });

  it('loads the vision tools (meal card) for a food list', () => {
    const matched = new Set(classifyByKeywords(issueExample));
    expect(matched.has('food')).toBe(true);
    expect(matched.has('vision')).toBe(false);
    expect(mealListCategories(issueExample, matched)).toEqual([
      'food',
      'vision',
    ]);
  });

  it('loads food and vision for a list no keyword recognised', () => {
    expect(mealListCategories('rice, dal and curd', new Set())).toEqual([
      'food',
      'vision',
    ]);
  });

  it('leaves an exercise list and short food messages alone', () => {
    const exercise = 'squats, lunges and planks';
    expect(
      mealListCategories(exercise, new Set(classifyByKeywords(exercise)))
    ).toEqual([]);
    const short = '2 eggs and a banana for breakfast';
    expect(
      mealListCategories(short, new Set(classifyByKeywords(short)))
    ).toEqual([]);
  });
});

describe('toolOutputSize', () => {
  it('measures text results by length', () => {
    expect(toolOutputSize('Logged 2 eggs')).toBe(13);
  });
  it('measures object results as JSON, not "[object Object]"', () => {
    const output = { text: 'Meal estimate', estimate: { items: [1, 2] } };
    expect(toolOutputSize(output)).toBe(JSON.stringify(output).length);
    expect(toolOutputSize(output)).not.toBe(15);
  });
  it('treats a missing result as empty', () => {
    expect(toolOutputSize(undefined)).toBe(0);
    expect(toolOutputSize(null)).toBe(0);
  });
});

describe('fullToolCategories', () => {
  const user = (content: string) => ({ role: 'user', content });

  it.each([
    'I eat 2 eggs, 1 spoon olive oil and 50gr bread.',
    'I am allergic to peanuts, save that',
    'Log 3 sets of 10 squats at 60 kg',
    'Remove the banana I ate at breakfast',
  ])('starts with the short tools for: %s', (text) => {
    expect(fullToolCategories([user(text)])).toEqual([]);
  });

  it.each([
    ['Rename my food Oatmel to Oatmeal', 'food'],
    ['Merge the duplicate bananas', 'food'],
    ['Save my breakfast from today as a meal called Morning Bowl', 'food'],
    ['Create a new meal from oats and milk', 'food'],
    ['Create a workout preset called Push', 'exercise'],
    ['My knee hurts, what can I do instead of squats?', 'exercise'],
  ])('sends the full tool for: %s', (text, category) => {
    expect(fullToolCategories([user(text)])).toContain(category);
  });

  it('keeps the full tool on later turns', () => {
    expect(
      fullToolCategories([user('rename my oatmeal'), user('and the milk')])
    ).toContain('food');
    expect(
      fullToolCategories([
        user('Benenne mein Essen um'),
        {
          role: 'assistant',
          parts: [
            {
              type: 'tool-sparky_enable_tools',
              input: { categories: ['food'] },
            },
          ],
        },
        user('ja'),
      ])
    ).toEqual(['food']);
  });
});

describe('getSystemPrompt rules for held-back tools', () => {
  it('leaves them out until the tool is in the request', () => {
    const prompt = (tools: string[]) =>
      getSystemPrompt(
        'UTC',
        'None',
        'full',
        ['food', 'exercise'],
        true,
        true,
        tools
      );
    expect(prompt([])).not.toContain('sparky_food_assistant_state');
    expect(prompt([])).not.toContain('propose_plan_changes');
    expect(prompt(['sparky_food_assistant_state'])).toContain(
      'sparky_food_assistant_state'
    );
    expect(prompt(['sparky_manage_workout_plans'])).toContain(
      'propose_plan_changes'
    );
  });
});

describe('health words', () => {
  it.each([
    ['I took my metformin this morning', ['medications']],
    ['When is my next Ozempic injection?', ['medications']],
    ['I have a headache, 6 out of 10', ['checkin']],
    ['Start a 16 hour fast now', ['checkin']],
    ['That was a fast reply', []],
  ])('classifies "%s" without an AI call', (text, categories) => {
    expect(classifyByKeywords(text)).toEqual(categories);
  });
});

describe('categoriesWithoutClassifier', () => {
  const chat = [
    { role: 'user', content: 'I ate chicken' },
    { role: 'assistant', content: 'Which one?' },
    { role: 'user', content: 'the grilled one' },
  ];

  it('stays with what the chat was about, and never sends every tool', () => {
    expect(categoriesWithoutClassifier(chat, ['goals'])).toEqual(['goals']);
    expect(categoriesWithoutClassifier(chat)).toEqual(['food']);
    expect(categoriesWithoutClassifier([chat[2]])).toEqual(['coaching']);
  });
});

describe('followUpCategories', () => {
  const chat = (...texts: string[]) =>
    texts.map((content) => ({ role: 'user', content }));

  it.each([
    ['Start a 16 hour fast now', 'how long until I can eat?', 'checkin'],
    ['How was my squat workout?', 'should I add weight?', 'exercise'],
    ['I ran 5 km', 'move it to before breakfast', 'exercise'],
    ['I ran 5 km', 'delete the last one', 'exercise'],
    ['I ran 5 km', 'delete this', 'exercise'],
  ])('keeps the topic of "%s" for "%s"', (first, next, category) => {
    expect(followUpCategories(chat(first, next))).toContain(category);
  });

  it.each([
    ['I ate two bananas', 'I weigh 82.4 kg today'],
    ['I ate two bananas', 'I ran 5 km this morning'],
    ['how is my workout?', 'what medications did i miss in the last week'],
    ['how is my workout?', 'my weight over the last 30 days'],
    ['how is my workout?', 'change this week to rest'],
    [
      'I ate two bananas',
      'I did it all today, a long run and then squats, lunges and planks',
    ],
  ])('starts afresh after "%s" for "%s"', (first, next) => {
    expect(followUpCategories(chat(first, next))).toEqual([]);
  });

  it('has nothing to keep on the first message', () => {
    expect(followUpCategories(chat('how long until I can eat?'))).toEqual([]);
  });
});

describe('goal changes named by nutrient', () => {
  it.each([
    'Set protein to 150 g',
    'raise my calories to 2,200',
    'cut carbs by 20',
  ])('sends "%s" to goals', (message) => {
    expect(classifyByKeywords(message)).toContain('goals');
  });

  it('does not load goals for logging', () => {
    expect(classifyByKeywords('I ate 150 g of protein pudding')).not.toContain(
      'goals'
    );
  });
});

describe('lastStepAnswers', () => {
  it.each([
    ['full', 15],
    ['core', 8],
  ] as const)('forbids calls only on the last %s step', (profile, ceiling) => {
    expect(lastStepAnswers(profile, ceiling - 2)).toEqual({});
    expect(lastStepAnswers(profile, ceiling - 1)).toEqual({
      toolChoice: 'none',
    });
  });
});

describe('amounts and vitamins', () => {
  it.each([
    'Did I get enough vitamin C yesterday?',
    'which vitamins am I low on',
    'I want to stay under 2300 mg sodium',
    'is 400mg caffeine safe',
  ])('does not send "%s" to medications', (message) => {
    expect(classifyByKeywords(message)).not.toContain('medications');
  });

  it.each(['took my vitamins', 'I took 500 mg magnesium'])(
    'sends "%s" to medications',
    (message) => {
      expect(classifyByKeywords(message)).toContain('medications');
    }
  );
});

describe('questions about how things are going', () => {
  it.each([
    'Based on my logging, tell me what I am doing good and what I need to improve',
    'what am I doing well, what am I doing wrong, and what should I improve?',
    'Is my diet going well?',
  ])('sends "%s" to reports and coaching, not to the meal card', (message) => {
    const matched = new Set(classifyByKeywords(message));
    expect([...matched]).toEqual(
      expect.arrayContaining(['reports', 'coaching'])
    );
    expect(mealListCategories(message, matched)).toEqual([]);
  });

  it.each([
    'eggs, toast and coffee',
    'I had rice, dal and curd',
    'What are the calories in rice, dal and curd?',
    'Tell me the calories of eggs, toast and coffee',
    'I had what I usually have: eggs, toast and coffee',
    'Can you log what I ate: eggs, toast and coffee',
  ])('still reads "%s" as a meal', (message) => {
    expect(looksLikeMealList(message)).toBe(true);
  });
});

describe('everyday wording', () => {
  it.each([
    ['how many cals in an avocado', 'food'],
    ['whats left for today', 'food'],
    ['did legs today', 'exercise'],
    ['bench 3x8 at 60', 'exercise'],
    ['back pain since yesterday', 'checkin'],
    ['im 180 lbs today', 'checkin'],
    ['i want to lose 5 kg', 'goals'],
    ['is 1500 calories too low for me', 'coaching'],
    ['why am i not losing weight', 'coaching'],
    ['took my vitamins', 'medications'],
    ['change to pounds', 'profile'],
  ])('sends "%s" to %s', (message, category) => {
    expect(classifyByKeywords(message)).toContain(category);
  });

  it.each(['hi', 'thanks!', 'Thank you so much', 'what can you do'])(
    'takes "%s" as small talk',
    (message) => {
      expect(SMALL_TALK.test(message)).toBe(true);
    }
  );

  it.each(['yes', 'ok', 'hi, I ate two bananas', 'great workout today'])(
    'does not take "%s" as small talk',
    (message) => {
      expect(SMALL_TALK.test(message)).toBe(false);
    }
  );

  const held = (content: string) =>
    heldBackChatTools([{ role: 'user', content }]);

  it.each(['ran 5k in 28 min', 'ran a 10k this morning', 'squat 5x5 80kg'])(
    'logs "%s" without the training plan tools',
    (message) => {
      expect(held(message)).toContain('sparky_manage_workout_plans');
    }
  );

  it.each([
    'whats my workout today',
    'train me for a 10k',
    'couch to 5k',
    'start a 5x5 program',
  ])('brings the training plan tools for "%s"', (message) => {
    expect(held(message)).not.toContain('sparky_manage_workout_plans');
  });

  it('keeps the short exercise tool for a heart rate', () => {
    expect(
      fullToolCategories([
        { role: 'user', content: 'my heart rate was 150 on the run' },
      ])
    ).toEqual([]);
  });
});
