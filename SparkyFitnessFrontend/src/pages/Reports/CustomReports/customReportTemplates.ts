import type { CustomReportConfig } from '@workspace/shared';
import type { Translator } from '@/pages/Reports/Compare/compareCopy';

// Starting points for a new report. The wording is translated when a template is
// picked, so a saved report keeps the labels it was made with.

export interface CustomReportTemplate {
  id: 'proteinPerWeight' | 'intakeVsExpenditure' | 'weightAndCalories';
  name: (t: Translator, weightUnit: string) => string;
  description: (t: Translator) => string;
  config: (t: Translator, weightUnit: string) => CustomReportConfig;
}

export const CUSTOM_REPORT_TEMPLATES: CustomReportTemplate[] = [
  {
    id: 'proteinPerWeight',
    name: (t, unit) =>
      t('reports.custom.templates.proteinPerWeight.name', {
        defaultValue: 'Protein per {{unit}} of body weight',
        unit,
      }),
    description: (t) =>
      t('reports.custom.templates.proteinPerWeight.description', {
        defaultValue:
          'Weekly protein divided by weekly weight, to see whether intake keeps up as you lose or gain.',
      }),
    config: (t, unit) => ({
      version: 1,
      bucket: 'week',
      series: [
        {
          id: 'protein',
          label: t('reports.custom.templates.labels.protein', {
            defaultValue: 'Protein',
          }),
          source: { kind: 'metric', metric: 'protein' },
          axis: 'left',
          chart: 'line',
          color: 3,
          smoothing: 'none',
        },
        {
          id: 'weight',
          label: t('reports.custom.templates.labels.weight', {
            defaultValue: 'Weight',
          }),
          source: { kind: 'metric', metric: 'weight' },
          axis: 'left',
          chart: 'line',
          color: 4,
          smoothing: 'none',
        },
        {
          id: 'protein_per_weight',
          label: t('reports.custom.templates.proteinPerWeight.name', {
            defaultValue: 'Protein per {{unit}} of body weight',
            unit,
          }),
          source: { kind: 'formula', expression: 'protein / weight' },
          axis: 'right',
          chart: 'bar',
          color: 0,
          smoothing: 'none',
        },
      ],
    }),
  },
  {
    id: 'intakeVsExpenditure',
    name: (t) =>
      t('reports.custom.templates.intakeVsExpenditure.name', {
        defaultValue: 'Intake against estimated expenditure',
      }),
    description: (t) =>
      t('reports.custom.templates.intakeVsExpenditure.description', {
        defaultValue:
          'What you ate against what the app estimates you burn, and the gap between them each week.',
      }),
    config: (t) => ({
      version: 1,
      bucket: 'week',
      series: [
        {
          id: 'calories',
          label: t('reports.custom.templates.labels.calories', {
            defaultValue: 'Calories eaten',
          }),
          source: { kind: 'metric', metric: 'calories' },
          axis: 'left',
          chart: 'line',
          color: 2,
          smoothing: 'none',
        },
        {
          id: 'expenditure',
          label: t('reports.custom.templates.labels.expenditure', {
            defaultValue: 'Estimated expenditure',
          }),
          source: { kind: 'metric', metric: 'expenditure' },
          axis: 'left',
          chart: 'line',
          color: 0,
          smoothing: 'none',
        },
        {
          id: 'gap',
          label: t('reports.custom.templates.labels.gap', {
            defaultValue: 'Eaten minus burned',
          }),
          source: { kind: 'formula', expression: 'calories - expenditure' },
          axis: 'right',
          chart: 'bar',
          color: 5,
          smoothing: 'none',
        },
      ],
    }),
  },
  {
    id: 'weightAndCalories',
    name: (t) =>
      t('reports.custom.templates.weightAndCalories.name', {
        defaultValue: 'Weight and calories',
      }),
    description: (t) =>
      t('reports.custom.templates.weightAndCalories.description', {
        defaultValue:
          'Your scale weight beside your average intake, to see how one follows the other.',
      }),
    config: (t) => ({
      version: 1,
      bucket: 'week',
      series: [
        {
          id: 'weight',
          label: t('reports.custom.templates.labels.weight', {
            defaultValue: 'Weight',
          }),
          source: { kind: 'metric', metric: 'weight' },
          axis: 'right',
          chart: 'line',
          color: 4,
          smoothing: 'ema',
        },
        {
          id: 'calories',
          label: t('reports.custom.templates.labels.calories', {
            defaultValue: 'Calories eaten',
          }),
          source: { kind: 'metric', metric: 'calories' },
          axis: 'left',
          chart: 'area',
          color: 2,
          smoothing: 'none',
        },
      ],
    }),
  },
];
