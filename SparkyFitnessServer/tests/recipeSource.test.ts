import { afterEach, describe, expect, it, vi } from 'vitest';
import { importedLineAmount, parseIngredientLine } from '@workspace/shared';

vi.mock('../utils/outboundUrlPolicy.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../utils/outboundUrlPolicy.js')>();
  return {
    ...actual,
    resolveFoodProviderNetworkPolicy: vi.fn(async () => ({
      allowPrivateNetwork: false,
      reason: 'public-only',
    })),
  };
});

const {
  extractStructuredRecipe,
  fetchRecipePage,
  htmlToText,
  recipeFromAiJson,
} = await import('../services/recipeSourceService.js');

describe('parseIngredientLine', () => {
  it.each([
    ['1 1/2 cups flour, sifted', 1.5, 'cup', 'flour, sifted'],
    ['1½ cups milk', 1.5, 'cup', 'milk'],
    ['½ tsp salt', 0.5, 'tsp', 'salt'],
    ['250g salmon fillet', 250, 'g', 'salmon fillet'],
    ['2-3 cloves garlic, minced', 2, 'clove', 'garlic, minced'],
    ['2 tbsp olive oil', 2, 'tbsp', 'olive oil'],
    ['1 T butter', 1, 'tbsp', 'butter'],
    ['1 t vanilla', 1, 'tsp', 'vanilla'],
    ['3 large eggs', 3, null, 'large eggs'],
    ['1,5 l water', 1.5, 'l', 'water'],
    ['1 cup of rice', 1, 'cup', 'rice'],
  ])('reads %s', (line, quantity, unit, name) => {
    expect(parseIngredientLine(line)).toEqual({
      text: line,
      quantity,
      unit,
      name,
    });
  });

  it('keeps a line without an amount whole', () => {
    expect(parseIngredientLine('Salt to taste')).toEqual({
      text: 'Salt to taste',
      quantity: null,
      unit: null,
      name: 'Salt to taste',
    });
  });
});

describe('importedLineAmount', () => {
  const grams = { serving_size: 100, serving_unit: 'g' };
  it('keeps an amount already in the serving unit', () => {
    expect(importedLineAmount({ quantity: 250, unit: 'g' }, grams)).toBe(250);
  });
  it('converts between units of the same kind', () => {
    expect(importedLineAmount({ quantity: 0.5, unit: 'kg' }, grams)).toBe(500);
    expect(
      importedLineAmount(
        { quantity: 2, unit: 'tbsp' },
        { serving_size: 1, serving_unit: 'tsp' }
      )
    ).toBeCloseTo(6, 3);
  });
  it('reads a bare count as that many servings', () => {
    expect(
      importedLineAmount(
        { quantity: 3, unit: null },
        { serving_size: 50, serving_unit: 'g' }
      )
    ).toBe(150);
  });
  it('gives up on units of different kinds or no amount', () => {
    expect(importedLineAmount({ quantity: 2, unit: 'cup' }, grams)).toBeNull();
    expect(
      importedLineAmount({ quantity: null, unit: null }, grams)
    ).toBeNull();
  });
});

const page = (jsonLd: unknown) =>
  `<html><head><script type="application/ld+json">${JSON.stringify(
    jsonLd
  )}</script></head><body><p>Hello</p></body></html>`;

describe('extractStructuredRecipe', () => {
  it('reads a Recipe inside @graph with sections, times and yield', () => {
    const html = page({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Site' },
        {
          '@type': ['Recipe'],
          name: 'Lemon Salmon &amp; Rice',
          description: '<p>Quick dinner</p>',
          recipeYield: ['4 servings', '4'],
          prepTime: 'PT15M',
          totalTime: 'PT45M',
          recipeCategory: 'Dinner',
          recipeCuisine: ['Mediterranean'],
          keywords: 'quick, fish',
          image: [{ url: '/img/salmon.jpg' }],
          recipeIngredient: ['4 salmon fillets', '2 tbsp olive oil'],
          recipeInstructions: [
            {
              '@type': 'HowToSection',
              name: 'Fish',
              itemListElement: [
                { '@type': 'HowToStep', text: 'Season the fish.' },
                { '@type': 'HowToStep', text: 'Bake 20 minutes.' },
              ],
            },
            { '@type': 'HowToStep', text: 'Serve with rice.' },
          ],
        },
      ],
    });
    const recipe = extractStructuredRecipe(
      html,
      'https://example.com/recipes/salmon'
    );
    expect(recipe).toMatchObject({
      method: 'structured',
      name: 'Lemon Salmon & Rice',
      description: 'Quick dinner',
      servings: 4,
      prepMinutes: 15,
      cookMinutes: 30,
      sourceUrl: 'https://example.com/recipes/salmon',
      imageUrl: 'https://example.com/img/salmon.jpg',
      tags: ['Dinner', 'Mediterranean', 'quick', 'fish'],
      steps: [
        { text: 'Season the fish.', section: 'Fish', timer_seconds: null },
        { text: 'Bake 20 minutes.', section: 'Fish', timer_seconds: null },
        { text: 'Serve with rice.', section: null, timer_seconds: null },
      ],
    });
    expect(recipe?.ingredients[1]).toEqual({
      text: '2 tbsp olive oil',
      quantity: 2,
      unit: 'tbsp',
      name: 'olive oil',
    });
  });

  it('reads instructions given as one block of text', () => {
    const recipe = extractStructuredRecipe(
      page({
        '@type': 'Recipe',
        name: 'Toast',
        recipeIngredient: ['1 slice bread'],
        recipeInstructions: 'Toast the bread.\nButter it.',
      }),
      null
    );
    expect(recipe?.steps.map((s) => s.text)).toEqual([
      'Toast the bread.',
      'Butter it.',
    ]);
  });

  it('returns null without a usable Recipe', () => {
    expect(extractStructuredRecipe('<html></html>', null)).toBeNull();
    expect(
      extractStructuredRecipe(page({ '@type': 'Recipe', name: 'Empty' }), null)
    ).toBeNull();
    expect(
      extractStructuredRecipe(
        '<script type="application/ld+json">{not json</script>',
        null
      )
    ).toBeNull();
  });
});

describe('htmlToText', () => {
  it('drops scripts and styles and keeps the words', () => {
    expect(
      htmlToText(
        '<head><title>x</title></head><style>a{}</style><script>evil()</script><p>Mix &amp; bake</p>'
      )
    ).toBe('Mix & bake');
  });
});

describe('recipeFromAiJson', () => {
  it('shapes the model answer and applies the limits', () => {
    const recipe = recipeFromAiJson(
      {
        name: 'Pancakes',
        servings: 2,
        prepMinutes: 5.4,
        cookMinutes: null,
        tags: ['Breakfast', 'breakfast'],
        ingredients: ['1 cup flour', 42],
        steps: ['Mix.', { text: 'Fry.', section: 'Cook' }, { nope: 1 }],
      },
      null
    );
    expect(recipe).toMatchObject({
      method: 'ai',
      name: 'Pancakes',
      servings: 2,
      prepMinutes: 5,
      cookMinutes: null,
      tags: ['Breakfast'],
      steps: [
        { text: 'Mix.', section: null },
        { text: 'Fry.', section: 'Cook' },
      ],
    });
    expect(recipe?.ingredients).toHaveLength(1);
  });

  it('is null when the model found no recipe', () => {
    expect(recipeFromAiJson({ name: null }, null)).toBeNull();
    expect(recipeFromAiJson({ name: 'X', ingredients: [] }, null)).toBeNull();
    expect(recipeFromAiJson('text', null)).toBeNull();
  });
});

describe('fetchRecipePage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses a non-web address', async () => {
    await expect(
      fetchRecipePage('ftp://example.com/x', false)
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_URL' });
  });

  it('refuses a private address', async () => {
    await expect(
      fetchRecipePage('http://127.0.0.1/recipe', false)
    ).rejects.toMatchObject({ status: 403, code: 'URL_BLOCKED' });
  });

  it('checks a redirect target again', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://10.0.0.5/admin' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      fetchRecipePage('https://93.184.216.34/r', false)
    ).rejects.toMatchObject({ code: 'URL_BLOCKED' });
  });

  it('refuses something that is not a web page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('%PDF', {
            status: 200,
            headers: { 'content-type': 'application/pdf' },
          })
      )
    );
    await expect(
      fetchRecipePage('https://93.184.216.34/r.pdf', false)
    ).rejects.toMatchObject({ code: 'NOT_HTML' });
  });
});

describe('page parsing cost', () => {
  it('reads a page of unterminated tags in linear time', () => {
    const html = '<script '.repeat(100_000) + '<p>Soup</p><';
    const started = Date.now();
    htmlToText(html);
    extractStructuredRecipe(html, null);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('still drops script and style elements from the text', () => {
    expect(
      htmlToText('<style>p{}</style><p>Soup</p><script>x()</script>')
    ).toBe('Soup');
  });
});
