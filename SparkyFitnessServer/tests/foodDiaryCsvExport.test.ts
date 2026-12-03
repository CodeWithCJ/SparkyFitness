import Papa from 'papaparse';
import type express from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportAllDiaryEntriesToCSVStream } from '../services/foodEntryService.js';
import foodRepository from '../models/foodRepository.js';
import goalRepository from '../models/goalRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import reportRepository from '../models/reportRepository.js';
import customNutrientService from '../services/customNutrientService.js';

vi.mock('../models/foodRepository');
vi.mock('../models/goalRepository');
vi.mock('../models/measurementRepository');
vi.mock('../models/reportRepository');
vi.mock('../services/customNutrientService');
vi.mock('../config/logging', () => ({ log: vi.fn() }));

// CWE-1236: the diary export carries free-text food, brand and meal names, and
// a food can come from someone else (a shared food, a family copy). Opening
// the file must never run one of them as a spreadsheet formula.
const formulaName = '=HYPERLINK("http://example.invalid","Open")';

const runExport = async (): Promise<string> => {
  const chunks: string[] = [];
  const res = {
    write: (chunk: string) => {
      chunks.push(chunk);
      return true;
    },
    end: vi.fn(),
    headersSent: true,
  } as unknown as express.Response;

  await exportAllDiaryEntriesToCSVStream('user-1', res, ',', 'en');
  return chunks.join('');
};

describe('exportAllDiaryEntriesToCSVStream', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(goalRepository.getAllHistoricalGoals).mockResolvedValue([]);
    vi.mocked(customNutrientService.getCustomNutrients).mockResolvedValue([]);
    vi.mocked(foodRepository.getFoodEntriesBatch).mockResolvedValue([
      {
        entry_date: '2026-11-30',
        meal_type: 'breakfast',
        food_name: formulaName,
        // Papa's own escapeFormulae: true lets these two through.
        brand_name: '\uFF1D1+1',
        unit: '\n=1',
        meal_name: '+cmd',
        quantity: 100,
        serving_size: 100,
        calories: 250,
        protein: 10,
      },
    ] as never);
    vi.mocked(
      foodRepository.getDailyNutritionSummariesByDates
    ).mockResolvedValue([]);
    vi.mocked(foodRepository.getDailyNutritionSummary).mockResolvedValue(
      null as never
    );
    vi.mocked(measurementRepository.getWaterIntakesByDates).mockResolvedValue(
      []
    );
    vi.mocked(
      measurementRepository.getWaterIntakeLogsByDates
    ).mockResolvedValue([]);
    vi.mocked(measurementRepository.getWaterIntakeByDate).mockResolvedValue(
      null as never
    );
    vi.mocked(reportRepository.getExerciseEntries).mockResolvedValue([]);
  });

  it('writes formula-like names as text', async () => {
    // The export joins Papa's chunks (\r\n inside) with \n; read both alike.
    const csv = (await runExport())
      .replace(/^\uFEFF/, '')
      .replace(/\r\n/g, '\n');
    const parsed = Papa.parse<string[]>(csv, { skipEmptyLines: true });

    expect(parsed.errors).toEqual([]);
    const cells = parsed.data.flat();
    expect(cells).toContain(`'${formulaName}`);
    expect(cells).toContain("'\uFF1D1+1");
    expect(cells).toContain("'\n=1");
    expect(cells).toContain("'+cmd");
    // Nothing the export wrote starts a live formula.
    expect(cells.filter((cell) => /^[=+\-@\n\uFF1D\uFF20]/.test(cell))).toEqual(
      []
    );
    // Numbers stay numbers.
    expect(cells).toContain('250.0');
  });
});
