// @ts-expect-error TS(7016): Could not find a declaration file for module 'swag... Remove this comment to see the full error message
import swaggerJsdoc from 'swagger-jsdoc';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  CALORIE_CYCLING_MAX_OFFSET,
  WEEKLY_CALORIE_BUDGET_MAX_SHIFT_PERCENT,
  WEEKLY_CALORIE_BUDGET_MIN_SHIFT_PERCENT,
  CALORIE_CYCLING_MODES,
  CALORIE_BURN_DEDUP_MODES,
  CHART_SCALE_MODES,
  FRONT_OF_PACK_REGIONS,
  FRONT_OF_PACK_WARNINGS,
  MAX_CALORIE_SAFETY_FLOOR,
  MIN_CALORIE_SAFETY_FLOOR,
  NUTRI_SCORE_CATEGORIES,
  labReportSummarySchema,
  updateLabReportBodySchema,
  deleteLabReportBodySchema,
  labReportDetailSchema,
  recipeImportSaveRequestSchema,
  recipeImportSuggestionRequestSchema,
  mergeLabMarkersBodySchema,
  mergeLabMarkersResponseSchema,
  labMarkerAliasResponseSchema,
  labMarkerNameResponseSchema,
  setLabMarkerNameBodySchema,
  recipeImportSyncPreviewSchema,
  recipeImportSyncRequestSchema,
  recipeImportSavedMappingsResponseSchema,
  activeFoodSourceSyncResponseSchema,
  createFoodSourceSyncRequestSchema,
  foodSourceSyncJobResponseSchema,
  MAX_GOAL_MODE_WEEKLY_CHANGE_KG,
} from '@workspace/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const swaggerScanPaths = [
  path.join(__dirname, '../routes/**/*.ts').replace(/\\/g, '/'),
  path.join(__dirname, '../models/**/*.ts').replace(/\\/g, '/'),
  path.join(__dirname, '../SparkyFitnessServer.ts').replace(/\\/g, '/'),
  path.join(__dirname, '../routes/**/*.js').replace(/\\/g, '/'),
  path.join(__dirname, '../models/**/*.js').replace(/\\/g, '/'),
  path.join(__dirname, '../SparkyFitnessServer.js').replace(/\\/g, '/'),
];

const mealEntryProperties = {
  meal_template_id: {
    nullable: true,
    type: 'string',
    format: 'uuid',
    description: 'The ID of the meal template used for this entry, if any.',
  },
  meal_type: {
    type: 'string',
    description: 'The type of meal (e.g., "Breakfast", "Lunch", "Dinner").',
  },
  meal_type_id: {
    type: 'string',
    format: 'uuid',
    description: 'The ID of the meal type.',
  },
  entry_date: {
    type: 'string',
    format: 'date',
    description: 'The date of the food entry meal (YYYY-MM-DD).',
  },
  name: {
    type: 'string',
    description: 'The name of the food entry meal.',
  },
  description: {
    type: 'string',
    description: 'A description of the food entry meal.',
  },
  quantity: {
    type: 'number',
    description: 'The total quantity of the meal.',
  },
  unit: {
    type: 'string',
    description: 'The unit of measurement for the meal.',
  },
  entry_time: {
    type: 'string',
    nullable: true,
    description: 'Time eaten (HH:MM).',
  },
  notes: { type: 'string', nullable: true },
  entry_total_servings: {
    type: 'number',
    nullable: true,
    minimum: 0,
    exclusiveMinimum: true,
  },
};
const mealIngredientProperties = {
  quantity: { type: 'number' },
  unit: { type: 'string' },
  variant_id: { type: 'string', format: 'uuid', nullable: true },
  food_name: { type: 'string' },
  serving_size: { type: 'number', minimum: 0, exclusiveMinimum: true },
  serving_unit: { type: 'string' },
  calories: { type: 'number', minimum: 0 },
};
const mealFoodId = { type: 'string', format: 'uuid' };
const loggedMealProperties = {
  ...mealEntryProperties,
  foods: {
    type: 'array',
    description:
      'A detached food needs its saved food_name, serving_size and calories when editing.',
    items: {
      type: 'object',
      properties: {
        ...mealIngredientProperties,
        food_id: { ...mealFoodId, nullable: true },
        food_entry_id: {
          type: 'string',
          format: 'uuid',
          nullable: true,
          description:
            'Return the component row ID when editing an ingredient, including a rename. Send null for a new or replacement ingredient. Older clients may omit this field.',
        },
      },
      required: ['quantity', 'unit'],
    },
  },
};

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'SparkyFitness API',
      version: '1.0.0',
      description:
        'API documentation for the SparkyFitness application, providing a comprehensive guide to all available endpoints. Have caution using the API directly, as improper use may lead to data loss or corruption.  Also note that the API is subject to change without notice due to heavy development, so always refer to the latest documentation for up-to-date information. It might have flaw and due to vite/nginx internal proxy actual end point accessed via front end URL might be different than hitting them directly on the server.',
      contact: {
        name: 'SparkyFitness Support',
      },
    },
    servers: [
      {
        url: '/api',
        description: 'Main API Server',
      },
    ],
    components: {
      securitySchemes: {
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: 'token',
          description:
            'Authentication token is stored in a secure, HTTP-only cookie named "token". Most endpoints require this for access.',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
          description: 'API key authentication via x-api-key header.',
        },
      },
      schemas: {
        RecipeImportSavedMappingsResponse: z.toJSONSchema(
          recipeImportSavedMappingsResponseSchema,
          { target: 'openapi-3.0', io: 'output' }
        ),
        RecipeImportSyncPreview: z.toJSONSchema(recipeImportSyncPreviewSchema, {
          target: 'openapi-3.0',
          io: 'output',
        }),
        RecipeImportSyncRequest: z.toJSONSchema(recipeImportSyncRequestSchema, {
          target: 'openapi-3.0',
          io: 'input',
        }),
        RecipeImportSaveRequest: z.toJSONSchema(recipeImportSaveRequestSchema, {
          target: 'openapi-3.0',
          io: 'input',
        }),
        RecipeImportSuggestionRequest: z.toJSONSchema(
          recipeImportSuggestionRequestSchema,
          { target: 'openapi-3.0', io: 'input' }
        ),
        FoodSourceSyncCreateRequest: z.toJSONSchema(
          createFoodSourceSyncRequestSchema,
          { target: 'openapi-3.0', io: 'input' }
        ),
        FoodSourceSyncJobResponse: z.toJSONSchema(
          foodSourceSyncJobResponseSchema,
          {
            target: 'openapi-3.0',
            io: 'output',
          }
        ),
        ActiveFoodSourceSyncResponse: z.toJSONSchema(
          activeFoodSourceSyncResponseSchema,
          { target: 'openapi-3.0', io: 'output' }
        ),
        LabMarker: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            unit: { type: 'string' },
            ref_range_low: { type: 'number', nullable: true },
            ref_range_high: { type: 'number', nullable: true },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
        },
        LabMarkerInput: {
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: {
            name: { type: 'string' },
            unit: { type: 'string' },
            ref_range_low: { type: 'number', nullable: true },
            ref_range_high: { type: 'number', nullable: true },
          },
        },
        Immunization: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            vaccine_name: { type: 'string' },
            vaccine_code: { type: 'string', nullable: true },
            administered_on: { type: 'string', format: 'date' },
            dose_number: { type: 'integer', nullable: true },
            lot_number: { type: 'string', nullable: true },
            administered_by: { type: 'string', nullable: true },
            site: { type: 'string', nullable: true },
            next_due_on: { type: 'string', format: 'date', nullable: true },
            notes: { type: 'string', nullable: true },
            source: { type: 'string', enum: ['manual', 'import'] },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
        },
        ImmunizationInput: {
          type: 'object',
          additionalProperties: false,
          required: ['vaccine_name', 'administered_on'],
          description:
            'next_due_on must not be before administered_on. The record is always stored as source manual.',
          properties: {
            vaccine_name: { type: 'string' },
            vaccine_code: { type: 'string', nullable: true },
            administered_on: { type: 'string', format: 'date' },
            dose_number: { type: 'integer', nullable: true },
            lot_number: { type: 'string', nullable: true },
            administered_by: { type: 'string', nullable: true },
            site: { type: 'string', nullable: true },
            next_due_on: { type: 'string', format: 'date', nullable: true },
            notes: { type: 'string', nullable: true },
          },
        },
        ImmunizationImportRecord: {
          type: 'object',
          required: [
            'vaccine_name',
            'administered_on',
            'dose_number',
            'lot_number',
            'administered_by',
            'site',
          ],
          description:
            "One reviewed vaccine. Every field must be present; the optional ones accept null. administered_on must not be after the person's today.",
          properties: {
            vaccine_name: { type: 'string', minLength: 1, maxLength: 200 },
            administered_on: { type: 'string', format: 'date' },
            dose_number: {
              type: 'integer',
              minimum: 1,
              maximum: 20,
              nullable: true,
            },
            lot_number: {
              type: 'string',
              minLength: 1,
              maxLength: 80,
              nullable: true,
            },
            administered_by: {
              type: 'string',
              minLength: 1,
              maxLength: 200,
              nullable: true,
            },
            site: {
              type: 'string',
              minLength: 1,
              maxLength: 80,
              nullable: true,
            },
          },
        },
        ImmunizationUpdate: {
          type: 'object',
          additionalProperties: false,
          description:
            'Send only the fields to change; null clears an optional field. next_due_on must not be before administered_on.',
          properties: {
            vaccine_name: { type: 'string' },
            vaccine_code: { type: 'string', nullable: true },
            administered_on: { type: 'string', format: 'date' },
            dose_number: { type: 'integer', nullable: true },
            lot_number: { type: 'string', nullable: true },
            administered_by: { type: 'string', nullable: true },
            site: { type: 'string', nullable: true },
            next_due_on: { type: 'string', format: 'date', nullable: true },
            notes: { type: 'string', nullable: true },
          },
        },
        LabMarkerUpdate: {
          type: 'object',
          additionalProperties: false,
          description: 'Send only the fields to change; null clears a bound.',
          properties: {
            name: { type: 'string' },
            unit: { type: 'string' },
            ref_range_low: { type: 'number', nullable: true },
            ref_range_high: { type: 'number', nullable: true },
          },
        },
        LabReportSummary: z.toJSONSchema(labReportSummarySchema, {
          target: 'openapi-3.0',
          io: 'output',
        }),
        UpdateLabReport: z.toJSONSchema(updateLabReportBodySchema, {
          target: 'openapi-3.0',
          io: 'input',
        }),
        DeleteLabReport: z.toJSONSchema(deleteLabReportBodySchema, {
          target: 'openapi-3.0',
          io: 'input',
        }),
        LabReportDetail: z.toJSONSchema(labReportDetailSchema, {
          target: 'openapi-3.0',
          io: 'output',
        }),
        LabResult: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            marker_key: {
              type: 'string',
              nullable: true,
              description: 'Built-in marker key, such as hba1c',
            },
            custom_marker_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            report_id: { type: 'string', format: 'uuid', nullable: true },
            report_origin: {
              type: 'string',
              enum: ['manual', 'imported', 'csv'],
              description:
                'Origin of the parent report. Omitted for standalone results.',
            },
            report_revision: {
              type: 'integer',
              minimum: 1,
              description:
                'Current revision of the linked report. Omitted for standalone results.',
            },
            report_created_at: {
              type: 'string',
              format: 'date-time',
              nullable: true,
            },
            report_position: { type: 'integer', minimum: 0, nullable: true },
            collected_time: {
              type: 'string',
              example: '08:30',
              nullable: true,
            },
            entry_date: { type: 'string', format: 'date' },
            value_numeric: { type: 'number', nullable: true },
            value_text: { type: 'string', nullable: true },
            unit: { type: 'string' },
            has_unit_history: {
              type: 'boolean',
              description:
                'Only on /latest. True if any result for this marker has a recorded unit, including text results.',
            },
            latest_numeric_unit: {
              type: 'string',
              nullable: true,
              description:
                'Only on /latest. Most recent recorded unit of a numeric result for this marker, or null if none. For comparison only.',
            },
            ref_range_low: { type: 'number', nullable: true },
            ref_range_high: { type: 'number', nullable: true },
            lab_name: { type: 'string', nullable: true },
            notes: { type: 'string', nullable: true },
            fasting: {
              type: 'boolean',
              nullable: true,
              description:
                'Whether the sample was taken fasting. Null when not recorded.',
            },
            source: { type: 'string', enum: ['manual', 'report', 'fhir'] },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
        },
        LabResultInput: {
          type: 'object',
          additionalProperties: false,
          required: ['entry_date'],
          description:
            'Exactly one of marker_key, custom_marker_id or custom_marker_name is non-null, and at least one of value_numeric or value_text is non-null. A null counts as not sent, as on the server.',
          oneOf: [
            {
              required: ['marker_key'],
              properties: { marker_key: { type: 'string' } },
            },
            {
              required: ['custom_marker_id'],
              properties: {
                custom_marker_id: { type: 'string', format: 'uuid' },
              },
            },
            {
              required: ['custom_marker_name'],
              properties: {
                custom_marker_name: { type: 'string', minLength: 1 },
              },
            },
          ],
          anyOf: [
            {
              required: ['value_numeric'],
              properties: { value_numeric: { type: 'number' } },
            },
            {
              required: ['value_text'],
              properties: { value_text: { type: 'string' } },
            },
          ],
          properties: {
            marker_key: {
              type: 'string',
              nullable: true,
              description: 'Built-in marker key, such as hba1c',
            },
            custom_marker_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            custom_marker_name: {
              type: 'string',
              nullable: true,
              maxLength: 120,
              description:
                "One of the user's own markers by name: reused when one has that name (any case), otherwise created with this result's unit and range, in the same transaction as the result.",
            },
            entry_date: { type: 'string', format: 'date' },
            value_numeric: { type: 'number', nullable: true },
            value_text: {
              type: 'string',
              nullable: true,
              minLength: 1,
              pattern: '\\S',
              description:
                'Qualitative result; must contain a non-space character. The server trims it first and then allows at most 200 characters.',
            },
            unit: { type: 'string' },
            ref_range_low: { type: 'number', nullable: true },
            ref_range_high: { type: 'number', nullable: true },
            lab_name: { type: 'string', nullable: true },
            notes: { type: 'string', nullable: true },
            fasting: {
              type: 'boolean',
              nullable: true,
              description:
                'Whether the sample was taken fasting. Null when not recorded.',
            },
            source: { type: 'string', enum: ['manual', 'report', 'fhir'] },
          },
        },
        ImportLabReportInput: {
          type: 'object',
          additionalProperties: false,
          required: ['entry_date', 'results'],
          properties: {
            client_request_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
              description:
                'A key made once per reviewed report and sent again on a retry. A key this user already used returns the report it saved, instead of saving the results again.',
            },
            lab_name: { type: 'string', nullable: true },
            entry_date: { type: 'string', format: 'date' },
            fasting: {
              type: 'boolean',
              nullable: true,
              description:
                "Whether the report's samples were taken fasting. A result's own fasting overrides it.",
            },
            results: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['value_numeric'],
                description:
                  'Exactly one of marker_key or marker_name is non-null.',
                oneOf: [
                  {
                    required: ['marker_key'],
                    properties: { marker_key: { type: 'string' } },
                  },
                  {
                    required: ['marker_name'],
                    properties: {
                      marker_name: { type: 'string', minLength: 1 },
                    },
                  },
                ],
                properties: {
                  marker_key: { type: 'string', nullable: true },
                  marker_name: { type: 'string', nullable: true },
                  value_numeric: { type: 'number' },
                  unit: { type: 'string' },
                  ref_range_low: { type: 'number', nullable: true },
                  ref_range_high: { type: 'number', nullable: true },
                  fasting: { type: 'boolean', nullable: true },
                },
              },
            },
          },
        },
        CreateLabReportInput: {
          type: 'object',
          additionalProperties: false,
          required: ['client_request_id', 'entry_date', 'results'],
          properties: {
            client_request_id: {
              type: 'string',
              format: 'uuid',
              description: 'Reuse only to retry this save.',
            },
            entry_date: { type: 'string', format: 'date' },
            collected_time: {
              type: 'string',
              example: '08:30',
              pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$',
              nullable: true,
              description: 'Local collection time (HH:mm)',
            },
            lab_name: { type: 'string', maxLength: 200, nullable: true },
            results: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: {
                type: 'object',
                additionalProperties: false,
                description:
                  'Provide one marker identifier or custom name and one numeric or text value.',
                allOf: [
                  {
                    oneOf: [
                      {
                        required: ['marker_key'],
                        properties: { marker_key: { type: 'string' } },
                      },
                      {
                        required: ['custom_marker_id'],
                        properties: { custom_marker_id: { type: 'string' } },
                      },
                      {
                        required: ['custom_marker_name'],
                        properties: { custom_marker_name: { type: 'string' } },
                      },
                    ],
                  },
                  {
                    oneOf: [
                      {
                        required: ['value_numeric'],
                        properties: { value_numeric: { type: 'number' } },
                      },
                      {
                        required: ['value_text'],
                        properties: { value_text: { type: 'string' } },
                      },
                    ],
                  },
                ],
                properties: {
                  marker_key: { type: 'string', nullable: true },
                  custom_marker_id: {
                    type: 'string',
                    format: 'uuid',
                    nullable: true,
                  },
                  custom_marker_name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 120,
                    nullable: true,
                  },
                  value_numeric: { type: 'number', nullable: true },
                  value_text: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 200,
                    nullable: true,
                  },
                  unit: { type: 'string', maxLength: 40 },
                  ref_range_low: { type: 'number', nullable: true },
                  ref_range_high: { type: 'number', nullable: true },
                  fasting: { type: 'boolean', nullable: true },
                  explicit_marker: { type: 'boolean' },
                  notes: { type: 'string', maxLength: 2000, nullable: true },
                },
              },
            },
          },
        },
        MergeLabMarkersInput: z.toJSONSchema(mergeLabMarkersBodySchema, {
          target: 'openapi-3.0',
          io: 'input',
        }),
        MergeLabMarkersResponse: z.toJSONSchema(mergeLabMarkersResponseSchema, {
          target: 'openapi-3.0',
        }),
        LabMarkerAlias: z.toJSONSchema(labMarkerAliasResponseSchema, {
          target: 'openapi-3.0',
        }),
        LabMarkerName: z.toJSONSchema(labMarkerNameResponseSchema, {
          target: 'openapi-3.0',
        }),
        SetLabMarkerNameInput: z.toJSONSchema(setLabMarkerNameBodySchema, {
          target: 'openapi-3.0',
          io: 'input',
        }),
        ImportLabReportResponse: {
          type: 'object',
          additionalProperties: false,
          properties: {
            report: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', format: 'uuid' },
                user_id: { type: 'string', format: 'uuid' },
                lab_name: { type: 'string', nullable: true },
                collected_time: {
                  type: 'string',
                  example: '08:30',
                  nullable: true,
                },
                origin: { type: 'string', enum: ['manual', 'imported', 'csv'] },
                revision: { type: 'integer', minimum: 1 },
                collected_on: {
                  type: 'string',
                  format: 'date',
                  nullable: true,
                },
                created_at: { type: 'string', format: 'date-time' },
              },
            },
            results: {
              type: 'array',
              items: { $ref: '#/components/schemas/LabResult' },
            },
          },
        },
        DeleteLabImportsResponse: {
          type: 'object',
          additionalProperties: false,
          properties: {
            reports: { type: 'integer' },
            results: { type: 'integer' },
            markers: { type: 'integer' },
          },
        },
        DeleteMarkerResultsResponse: {
          type: 'object',
          additionalProperties: false,
          properties: { results: { type: 'integer' } },
        },
        LabResultUpdate: {
          type: 'object',
          additionalProperties: false,
          description:
            'Send marker_key or custom_marker_id (not both) to move the result to another marker.',
          properties: {
            report_revision: {
              type: 'integer',
              minimum: 1,
              description:
                'Send the revision from the linked result to reject a stale edit with 409.',
            },
            marker_key: { type: 'string' },
            custom_marker_id: { type: 'string', format: 'uuid' },
            entry_date: { type: 'string', format: 'date' },
            value_numeric: { type: 'number', nullable: true },
            value_text: {
              type: 'string',
              nullable: true,
              minLength: 1,
              pattern: '\\S',
              description:
                'Qualitative result; must contain a non-space character. The server trims it first and then allows at most 200 characters.',
            },
            unit: { type: 'string' },
            ref_range_low: { type: 'number', nullable: true },
            ref_range_high: { type: 'number', nullable: true },
            lab_name: { type: 'string', nullable: true },
            notes: { type: 'string', nullable: true },
          },
        },
        Exercise: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the exercise.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the exercise.',
            },
            name: {
              type: 'string',
              description: 'The name of the exercise.',
            },
            category: {
              type: 'string',
              description:
                'The category of the exercise (e.g., "Strength", "Cardio").',
            },
            modality: {
              type: 'string',
              enum: [
                'weight_reps',
                'reps_only',
                'bodyweight_reps',
                'weight_duration',
                'weight_distance',
                'duration',
                'duration_distance',
              ],
              description:
                'Which per-set editor clients render for the exercise. Derived from the category when not supplied on create.',
            },
            equipment: {
              type: 'array',
              items: {
                type: 'string',
              },
              description: 'A list of equipment required for the exercise.',
            },
            muscle_groups: {
              type: 'array',
              items: {
                type: 'string',
              },
              description: 'A list of muscle groups targeted by the exercise.',
            },
            description: {
              type: 'string',
              description: 'A detailed description of the exercise.',
            },
            instructions: {
              type: 'array',
              items: {
                type: 'string',
              },
              description:
                'Step-by-step instructions for performing the exercise.',
            },
            images: {
              type: 'array',
              items: {
                type: 'string',
              },
              description:
                'URLs or paths to images demonstrating the exercise.',
            },
            is_public: {
              type: 'boolean',
              description: 'Indicates if the exercise is publicly available.',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the exercise was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the exercise was last updated.',
            },
          },
          required: ['id', 'user_id', 'name', 'category'],
        },
        Food: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the food.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the food.',
            },
            name: {
              type: 'string',
              description: 'The name of the food.',
            },
            default_variant: {
              $ref: '#/components/schemas/FoodVariant',
              description: 'The default nutritional variant for this food.',
            },
            is_public: {
              type: 'boolean',
              description: 'Indicates if the food is publicly available.',
            },
            brand: {
              type: 'string',
              description: 'The brand name of the food.',
            },
            barcode: {
              type: 'string',
              description: 'The barcode of the food.',
            },
            provider_type: {
              type: 'string',
              description: 'The type of provider (e.g., "mealie").',
            },
            provider_external_id: {
              type: 'string',
              description: 'The external ID from the provider.',
            },
            is_custom: {
              type: 'boolean',
              description:
                'Indicates if the food is a custom entry created by the user.',
            },
            shared_with_public: {
              type: 'boolean',
              description: 'Indicates if the food is shared with the public.',
            },
            is_quick_food: {
              type: 'boolean',
              description: 'Indicates if the food is marked for quick access.',
            },
            nutri_score_category: {
              type: 'string',
              nullable: true,
              enum: [...NUTRI_SCORE_CATEGORIES],
              description:
                'Nutri-Score table used for this food. Null is scored with the general table. Editable by the user; Open Food Facts imports set it from the product categories.',
            },
            fruit_veg_legume_percent: {
              type: 'number',
              nullable: true,
              minimum: 0,
              maximum: 100,
              description:
                'Share of fruit, vegetables and legumes used by Nutri-Score. Null is scored as 0.',
            },
            provider_nutriscore_grade: {
              type: 'string',
              nullable: true,
              enum: ['a', 'b', 'c', 'd', 'e'],
              readOnly: true,
              description:
                'Nutri-Score grade published by Open Food Facts; preferred over the computed grade. Set only by the Open Food Facts import path: create and update requests never store a client-sent value.',
            },
            health_score: {
              type: 'object',
              readOnly: true,
              description:
                'Computed on read. nutri_score is null when the default serving has no weight/volume basis; warnings lists the front-of-pack "high in" warnings for every supported region.',
              properties: {
                nutri_score: {
                  type: 'object',
                  nullable: true,
                  properties: {
                    grade: { type: 'string', enum: ['a', 'b', 'c', 'd', 'e'] },
                    score: { type: 'integer', nullable: true },
                    source: { type: 'string', enum: ['provider', 'computed'] },
                  },
                },
                warnings: {
                  type: 'object',
                  properties: Object.fromEntries(
                    ['brazil', 'chile', 'mexico'].map((region) => [
                      region,
                      {
                        type: 'array',
                        items: {
                          type: 'string',
                          enum: [...FRONT_OF_PACK_WARNINGS],
                        },
                      },
                    ])
                  ),
                },
              },
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the food was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the food was last updated.',
            },
          },
          required: ['id', 'user_id', 'name'],
        },
        FoodVariant: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the food variant.',
            },
            food_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the food this variant belongs to.',
            },
            serving_size: {
              type: 'string',
              description: 'The serving size of the variant (e.g., "1 cup").',
            },
            data: {
              type: 'object',
              description: 'Nutritional data for this specific variant.',
            },
          },
          required: ['id', 'food_id', 'serving_size', 'data'],
        },
        FoodEntryMealCreate: {
          type: 'object',
          properties: {
            ...mealEntryProperties,
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the food entry meal.',
            },
            foods: {
              type: 'array',
              description:
                'If omitted, ingredients come from the meal template.',
              items: {
                oneOf: [
                  {
                    type: 'object',
                    properties: {
                      ...mealIngredientProperties,
                      item_type: { type: 'string', enum: ['food'] },
                      food_id: mealFoodId,
                    },
                    required: ['food_id', 'quantity', 'unit'],
                  },
                  {
                    type: 'object',
                    description:
                      'A nested meal can use its snapshot if the child meal was deleted.',
                    properties: {
                      ...mealIngredientProperties,
                      item_type: { type: 'string', enum: ['meal'] },
                      child_meal_id: {
                        type: 'string',
                        format: 'uuid',
                        nullable: true,
                      },
                    },
                    required: ['item_type', 'quantity', 'unit'],
                  },
                ],
              },
            },
          },
          required: ['entry_date'],
        },
        FoodEntryMealUpdate: {
          type: 'object',
          description:
            'Include foods when changing the meal portion, date or meal type. Metadata-only edits can omit foods.',
          properties: loggedMealProperties,
        },
        FoodEntryMeal: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the food entry meal.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the food entry meal.',
            },
            ...loggedMealProperties,
            created_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the food entry meal was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the food entry meal was last updated.',
            },
          },
          required: [
            'user_id',
            'meal_type',
            'entry_date',
            'name',
            'foods',
            'quantity',
            'unit',
          ],
        },
        MealDayPreset: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the meal day preset.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the meal day preset.',
            },
            name: {
              type: 'string',
              description: 'The name of the meal day preset.',
            },
            description: {
              type: 'string',
              description: 'A description of the meal day preset.',
            },
            meals: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  meal_type: {
                    type: 'string',
                    description:
                      'The type of meal (e.g., "Breakfast", "Lunch").',
                  },
                  food_ids: {
                    type: 'array',
                    items: {
                      type: 'string',
                      format: 'uuid',
                    },
                    description: 'List of food IDs included in this meal.',
                  },
                },
                required: ['meal_type', 'food_ids'],
              },
              description: 'The meals included in this preset.',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the meal day preset was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the meal day preset was last updated.',
            },
          },
          required: ['user_id', 'name', 'meals'],
        },
        MealPlanTemplate: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the meal plan template.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description:
                'The ID of the user who owns the meal plan template.',
            },
            name: {
              type: 'string',
              description: 'The name of the meal plan template.',
            },
            description: {
              type: 'string',
              description: 'A description of the meal plan template.',
            },
            day_presets: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  day_of_week: {
                    type: 'string',
                    enum: [
                      'monday',
                      'tuesday',
                      'wednesday',
                      'thursday',
                      'friday',
                      'saturday',
                      'sunday',
                    ],
                    description: 'The day of the week for this preset.',
                  },
                  meal_day_preset_id: {
                    type: 'string',
                    format: 'uuid',
                    description:
                      'The ID of the meal day preset to use for this day.',
                  },
                },
                required: ['day_of_week', 'meal_day_preset_id'],
              },
              description:
                'The meal day presets assigned to each day of the week.',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the meal plan template was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the meal plan template was last updated.',
            },
          },
          required: ['user_id', 'name', 'day_presets'],
        },
        MealType: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the meal type.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description:
                'The ID of the user who owns the meal type (null for system defaults).',
            },
            name: {
              type: 'string',
              description:
                'The name of the meal type (e.g., "Breakfast", "Lunch").',
            },
            sort_order: {
              type: 'integer',
              description: 'The order in which meal types should be displayed.',
            },
            is_system_default: {
              type: 'boolean',
              description: 'Indicates if this is a system default meal type.',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the meal type was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the meal type was last updated.',
            },
          },
          required: ['id', 'name', 'sort_order', 'is_system_default'],
        },
        CustomNutrient: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the custom nutrient.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the custom nutrient.',
            },
            name: {
              type: 'string',
              description: 'The name of the custom nutrient.',
            },
            unit: {
              type: 'string',
              description: 'The unit of measurement for the custom nutrient.',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the custom nutrient was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the custom nutrient was last updated.',
            },
          },
          required: ['id', 'user_id', 'name', 'unit'],
        },
        NutrientDisplayPreference: {
          type: 'object',
          properties: {
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the preference.',
            },
            view_group: {
              type: 'string',
              description:
                'The group for which the preference applies (e.g., "daily", "meal").',
            },
            platform: {
              type: 'string',
              description:
                'The platform for which the preference applies (e.g., "web", "mobile").',
            },
            visible_nutrients: {
              type: 'array',
              items: {
                type: 'string',
              },
              description: 'An array of nutrient names that should be visible.',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the preference was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the preference was last updated.',
            },
          },
          required: ['user_id', 'view_group', 'platform', 'visible_nutrients'],
        },
        ExerciseEntry: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the exercise entry.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the exercise entry.',
            },
            exercise_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the exercise performed.',
            },
            exercise_name: {
              type: 'string',
              description:
                'Name stored on this entry. Optional on create; when omitted the library exercise name is used.',
            },
            duration_minutes: {
              type: 'number',
              description: 'The duration of the exercise in minutes.',
            },
            calories_burned: {
              type: 'number',
              description: 'The number of calories burned during the exercise.',
            },
            entry_date: {
              type: 'string',
              format: 'date',
              description: 'The date of the exercise entry (YYYY-MM-DD).',
            },
            notes: {
              type: 'string',
              description: 'Any additional notes for the exercise entry.',
            },
            sets: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  reps: {
                    type: 'number',
                  },
                  weight: {
                    type: 'number',
                  },
                  duration: {
                    type: 'integer',
                    description: 'Duration in seconds',
                  },
                  distance: {
                    type: 'number',
                    description: 'Distance in km',
                  },
                },
              },
              description:
                'Details of sets performed (reps, weight, duration in seconds, distance in km).',
            },
            reps: {
              type: 'number',
              description: 'Total repetitions (if not detailed in sets).',
            },
            weight: {
              type: 'number',
              description: 'Weight used (if not detailed in sets).',
            },
            workout_plan_assignment_id: {
              type: 'string',
              format: 'uuid',
              description:
                'The ID of the workout plan assignment this entry belongs to.',
            },
            image_url: {
              type: 'string',
              format: 'url',
              description:
                'URL to an image associated with the exercise entry.',
            },
            distance: {
              type: 'number',
              description: 'Distance covered for cardio exercises.',
            },
            avg_heart_rate: {
              type: 'number',
              description: 'Average heart rate during the exercise.',
            },
            activity_details: {
              type: 'object',
              description: 'Additional activity-specific details (JSONB).',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the exercise entry was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the exercise entry was last updated.',
            },
          },
          required: ['user_id', 'exercise_id', 'entry_date'],
        },
        ExercisePresetEntry: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description:
                'The unique identifier for the exercise preset entry.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the entry.',
            },
            workout_preset_id: {
              type: 'string',
              format: 'uuid',
              description:
                'The ID of the workout preset this entry originated from.',
            },
            name: {
              type: 'string',
              description: 'The name of the logged workout.',
            },
            description: {
              type: 'string',
              description: 'A description of the logged workout.',
            },
            entry_date: {
              type: 'string',
              format: 'date',
              description: 'The date the workout was logged (YYYY-MM-DD).',
            },
            notes: {
              type: 'string',
              description: 'Additional notes for the logged workout.',
            },
            source: {
              type: 'string',
              description:
                'The source of the entry (e.g., "manual", "Garmin Connect").',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the entry was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the entry was last updated.',
            },
          },
          required: ['user_id', 'workout_preset_id', 'name', 'entry_date'],
        },
        FastingLog: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the fasting log.',
            },
            user_id: {
              type: 'string',
              format: 'uuid',
              description: 'The ID of the user who owns the fasting log.',
            },
            start_time: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the fast started.',
            },
            target_end_time: {
              type: 'string',
              format: 'date-time',
              description: 'The scheduled or target end time for the fast.',
            },
            end_time: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the fast ended (null for active fasts).',
            },
            duration_minutes: {
              type: 'integer',
              description: 'The total duration of the fast in minutes.',
            },
            fasting_type: {
              type: 'string',
              description: 'The type of fast (e.g., "16:8", "20:4", "OMAD").',
            },
            status: {
              type: 'string',
              enum: ['ACTIVE', 'COMPLETED'],
              description: 'The status of the fasting log.',
            },
            outcome: {
              type: 'string',
              nullable: true,
              enum: [
                'completed',
                'ended_early',
                'extended',
                'interrupted',
                'manual',
                null,
              ],
              description: 'How the fast ended (optional).',
            },
            end_reason: {
              type: 'string',
              nullable: true,
              description:
                'Main reason the fast ended (optional), for example hunger or social.',
            },
            secondary_reasons: {
              type: 'array',
              nullable: true,
              items: { type: 'string' },
              description: 'Other reasons that contributed (optional).',
            },
            difficulty: {
              type: 'integer',
              nullable: true,
              minimum: 0,
              maximum: 10,
              description: 'How hard the fast was, 0 to 10 (optional).',
            },
            notes: {
              type: 'string',
              nullable: true,
              description:
                'Free-text note about how the fast ended (optional).',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the log was created.',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              description: 'The date and time when the log was last updated.',
            },
          },
          required: ['id', 'user_id', 'start_time', 'fasting_type', 'status'],
        },
        WorkoutPreset: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            description: { type: 'string' },
            is_public: { type: 'boolean' },
            workout_format: {
              type: 'string',
              enum: [
                'standard',
                'interval',
                'tabata',
                'amrap',
                'emom',
                'for_time',
              ],
              default: 'standard',
            },
            time_cap_seconds: { type: 'integer', nullable: true },
            exercises: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'integer' },
                  exercise_id: { type: 'string', format: 'uuid' },
                  exercise_name: { type: 'string' },
                  image_url: { type: 'string', nullable: true },
                  superset_group: { type: 'integer', nullable: true },
                  ramp_increment: {
                    type: 'number',
                    nullable: true,
                    minimum: -9999.99,
                    maximum: 9999.99,
                    description:
                      'Kg added to each successive working set within one session (negative ramps down; warm-up and drop sets skipped). Null = off. Separate from the between-session progression increment.',
                  },
                  failures_allowed: {
                    type: 'integer',
                    nullable: true,
                    minimum: 0,
                    maximum: 5,
                    description:
                      'Weight progression only: consecutive sessions that may miss the goal before a deload (0 deloads after the first miss). Null = off.',
                  },
                  deload_percent: {
                    type: 'number',
                    nullable: true,
                    minimum: 1,
                    maximum: 50,
                    description:
                      'Percent taken off the weight on a deload, rounded down to a loadable weight. Null = 10 (5 for double progression).',
                  },
                  amrap_bonus_reps: {
                    type: 'integer',
                    nullable: true,
                    minimum: 1,
                    maximum: 100,
                    description:
                      'Weight progression only: reps on the last working AMRAP set that earn a larger increment. Null = off.',
                  },
                  amrap_bonus_multiplier: {
                    type: 'number',
                    nullable: true,
                    minimum: 1,
                    exclusiveMinimum: true,
                    maximum: 5,
                    description:
                      'Multiple of the increment the AMRAP bonus adds. Null = 2.',
                  },
                  rep_range_min: {
                    type: 'integer',
                    nullable: true,
                    minimum: 1,
                    maximum: 100,
                    description:
                      'Double progression only: bottom of the rep range; rep_goal is the top (null = 12). Null = 8.',
                  },
                  rep_step: {
                    type: 'integer',
                    nullable: true,
                    minimum: 1,
                    maximum: 10,
                    description:
                      'Double progression only: reps each working set goes up by per session. Null = 1.',
                  },
                  sets: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/WorkoutSet' },
                  },
                },
              },
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['id', 'user_id', 'name'],
        },
        WorkoutSet: {
          type: 'object',
          properties: {
            id: { type: 'integer', description: 'Internal ID of the set' },
            set_number: { type: 'integer' },
            set_type: {
              type: 'string',
              description: 'e.g., "Normal", "Warmup", "Dropset"',
            },
            reps: { type: 'integer', nullable: true },
            weight: { type: 'number', nullable: true },
            duration: {
              type: 'integer',
              nullable: true,
              description: 'Duration in seconds',
            },
            distance: {
              type: 'number',
              nullable: true,
              description: 'Distance in km (cardio sets)',
            },
            rest_time: {
              type: 'integer',
              nullable: true,
              description: 'Rest time in seconds',
            },
            notes: { type: 'string', nullable: true },
          },
          required: ['set_number', 'set_type'],
        },
        WorkoutPlanTemplate: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            plan_name: { type: 'string' },
            description: { type: 'string' },
            start_date: { type: 'string', format: 'date-time' },
            end_date: { type: 'string', format: 'date-time', nullable: true },
            is_active: { type: 'boolean' },
            training_days: {
              type: 'array',
              items: { type: 'integer', minimum: 0, maximum: 6 },
              description:
                'Weekdays a sequential plan is trained on, 0 = Sunday. Leave it out of an update to keep the stored days; an empty list clears them.',
            },
            assignments: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'integer' },
                  day_of_week: {
                    type: 'integer',
                    description: '0-6 (Sunday-Saturday)',
                  },
                  workout_preset_id: {
                    type: 'string',
                    format: 'uuid',
                    nullable: true,
                  },
                  workout_preset_name: { type: 'string', nullable: true },
                  exercise_id: {
                    type: 'string',
                    format: 'uuid',
                    nullable: true,
                  },
                  exercise_name: { type: 'string', nullable: true },
                  sets: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/WorkoutSet' },
                  },
                },
              },
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['id', 'user_id', 'plan_name', 'start_date', 'is_active'],
        },
        WeeklyGoalPlan: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            plan_name: { type: 'string' },
            start_date: { type: 'string', format: 'date' },
            end_date: { type: 'string', format: 'date', nullable: true },
            is_active: { type: 'boolean' },
            monday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            tuesday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            wednesday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            thursday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            friday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            saturday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            sunday_preset_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['id', 'user_id', 'plan_name', 'start_date', 'is_active'],
        },
        MoodEntry: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            mood_value: {
              type: 'integer',
              nullable: true,
              description:
                'Null for a check-in that only records energy, focus, notes or tags. ' +
                'Mood intensity on a 10-100 scale, banded 10-15 Sad, 16-25 Angry, ' +
                '26-35 Worried, 36-45 Neutral, 46-55 Thoughtful, 56-65 Calm, ' +
                '66-75 Confident, 76-85 Happy, 86-100 Excited',
            },
            energy_value: {
              type: 'integer',
              minimum: 1,
              maximum: 5,
              nullable: true,
            },
            focus_value: {
              type: 'integer',
              minimum: 1,
              maximum: 5,
              nullable: true,
            },
            notes: { type: 'string', nullable: true },
            entry_date: { type: 'string', format: 'date' },
            entry_timestamp: {
              type: 'string',
              format: 'date-time',
              description: 'When the check-in happened.',
            },
            source: {
              type: 'string',
              enum: ['manual', 'garmin', 'import'],
              description:
                "'manual' for check-ins a person or the AI logged; 'garmin' and 'import' for moods derived from synced data.",
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['entry_date'],
        },
        SleepEntry: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            entry_date: { type: 'string', format: 'date' },
            bedtime: { type: 'string', format: 'date-time' },
            wake_time: { type: 'string', format: 'date-time' },
            duration_in_seconds: { type: 'integer' },
            source: { type: 'string' },
            sleep_score: { type: 'integer', nullable: true },
            record_timezone: {
              type: 'string',
              nullable: true,
              description:
                'IANA timezone the entry was recorded in. NULL falls back to record_utc_offset_minutes, then the profile timezone.',
            },
            record_utc_offset_minutes: {
              type: 'integer',
              nullable: true,
              description:
                'UTC offset in minutes at recording time; used when record_timezone is absent.',
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: [
            'entry_date',
            'bedtime',
            'wake_time',
            'duration_in_seconds',
          ],
        },
        SleepAnalytics: {
          type: 'object',
          properties: {
            date: { type: 'string', format: 'date' },
            totalSleepDuration: { type: 'integer' },
            timeAsleep: { type: 'integer' },
            sleepScore: { type: 'number' },
            earliestBedtime: {
              type: 'string',
              format: 'date-time',
              nullable: true,
            },
            latestWakeTime: {
              type: 'string',
              format: 'date-time',
              nullable: true,
            },
            sleepEfficiency: { type: 'number' },
            sleepDebt: { type: 'number' },
            stagePercentages: {
              type: 'object',
              additionalProperties: { type: 'number' },
            },
            awakePeriods: { type: 'integer' },
            totalAwakeDuration: { type: 'integer' },
          },
        },
        WaterIntake: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            entry_date: { type: 'string', format: 'date' },
            water_ml: {
              type: 'number',
              description: 'Water amount in milliliters',
            },
            source: {
              type: 'string',
              description:
                'Source of the entry (e.g. manual, healthkit, healthconnect)',
            },
            created_by_user_id: { type: 'string', format: 'uuid' },
            updated_by_user_id: { type: 'string', format: 'uuid' },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['entry_date', 'water_ml'],
        },
        WaterContainer: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            user_id: { type: 'string', format: 'uuid' },
            name: { type: 'string' },
            volume: { type: 'number', description: 'Volume in specified unit' },
            unit: { type: 'string', description: 'ml, oz, etc.' },
            is_primary: { type: 'boolean' },
            servings_per_container: { type: 'number' },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['name', 'volume', 'unit'],
        },
        CheckInMeasurement: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            entry_date: { type: 'string', format: 'date' },
            weight: { type: 'number', nullable: true },
            neck: { type: 'number', nullable: true },
            waist: { type: 'number', nullable: true },
            hips: { type: 'number', nullable: true },
            steps: { type: 'number', nullable: true },
            height: { type: 'number', nullable: true },
            body_fat_percentage: { type: 'number', nullable: true },
            muscle_mass_kg: { type: 'number', nullable: true },
            bone_mass_kg: { type: 'number', nullable: true },
            body_water_percentage: { type: 'number', nullable: true },
            body_water_mass_kg: {
              type: 'number',
              nullable: true,
              readOnly: true,
              description:
                'Water mass in kg, measured or calculated when the percentage was saved.',
            },
            bmr: {
              type: 'number',
              nullable: true,
              minimum: 300,
              maximum: 10000,
              description: 'Basal Metabolic Rate in kcal',
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['entry_date'],
        },
        CustomMeasurementCategory: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid', nullable: true },
            name: { type: 'string' },
            display_name: { type: 'string', nullable: true },
            frequency: { type: 'string' },
            measurement_type: { type: 'string', nullable: true },
            data_type: {
              type: 'string',
              enum: ['numeric', 'boolean', 'text'],
              nullable: true,
            },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['name', 'frequency'],
        },
        CustomMeasurementEntry: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            category_id: { type: 'string', format: 'uuid' },
            value: {
              type: 'string',
              description:
                'Value as string, castable based on category data_type',
            },
            entry_date: { type: 'string', format: 'date' },
            entry_hour: { type: 'integer', nullable: true },
            entry_timestamp: {
              type: 'string',
              format: 'date-time',
              nullable: true,
            },
            notes: { type: 'string', nullable: true },
            source: { type: 'string' },
            created_at: { type: 'string', format: 'date-time' },
            updated_at: { type: 'string', format: 'date-time' },
          },
          required: ['category_id', 'value', 'entry_date'],
        },
        UserGoal: {
          type: 'object',
          properties: {
            goal_date: { type: 'string', format: 'date', nullable: true },
            calories: { type: 'number' },
            protein: { type: 'number' },
            carbs: { type: 'number' },
            fat: { type: 'number' },
            water_goal_ml: { type: 'number' },
            protein_percentage: { type: 'number' },
            carbs_percentage: { type: 'number' },
            fat_percentage: { type: 'number' },
            target_exercise_calories_burned: { type: 'number', nullable: true },
            target_exercise_duration_minutes: {
              type: 'integer',
              nullable: true,
            },
            target_steps: { type: 'integer', nullable: true },
          },
        },
        GoalPreset: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            user_id: { type: 'string', format: 'uuid' },
            preset_name: { type: 'string' },
            calories: { type: 'number' },
            protein: { type: 'number' },
            carbs: { type: 'number' },
            fat: { type: 'number' },
            water_goal: { type: 'number' },
            protein_percentage: { type: 'number' },
            carbs_percentage: { type: 'number' },
            fat_percentage: { type: 'number' },
          },
          required: ['preset_name', 'calories'],
        },
        UserPreferences: {
          type: 'object',
          properties: {
            user_id: { type: 'string', format: 'uuid' },
            voice_input_enabled: {
              type: 'boolean',
              default: true,
              description:
                'Show voice dictation in web and mobile chat. Turning this off preserves the selected voice configuration. Omitted values are unchanged on update.',
            },
            active_voice_ai_service_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
              description:
                'Explicit audio-capable AI configuration for voice transcription. Null selects system recognition, never the chat provider. Omitted values are unchanged on update.',
            },
            language: { type: 'string' },
            theme: { type: 'string' },
            timezone: { type: 'string' },
            unit_system: { type: 'string', enum: ['metric', 'imperial'] },
            meal_calorie_distribution: { type: 'object' },
            goal_mode: {
              type: 'string',
              enum: [
                'maintain',
                'recomp',
                'cut',
                'high_cut',
                'lean_bulk',
                'bulk',
                'manual',
                'weekly',
              ],
              description:
                'Weekly uses goal_mode_weekly_change_kg; all other modes retain their percentage-based behavior.',
            },
            goal_mode_weekly_change_kg: {
              type: 'number',
              minimum: -MAX_GOAL_MODE_WEEKLY_CHANGE_KG,
              maximum: MAX_GOAL_MODE_WEEKLY_CHANGE_KG,
              multipleOf: 0.001,
              default: 0,
              description:
                'Signed kg/week: negative loses, positive gains, zero maintains. Used only in weekly goal mode. Omitted values are unchanged on update.',
            },
            calorie_safety_floor_mode: {
              type: 'string',
              enum: ['standard', 'custom', 'disabled'],
              description:
                'Controls adaptive calorie-target clamping. Standard uses the recommended RMR/clinical floor, custom uses calorie_safety_floor_value, and disabled only reports health warnings.',
            },
            calorie_safety_floor_value: {
              type: 'integer',
              minimum: MIN_CALORIE_SAFETY_FLOOR,
              maximum: MAX_CALORIE_SAFETY_FLOOR,
              description:
                'Custom calorie safety floor in kcal/day. Used when calorie_safety_floor_mode is custom.',
            },
            calorie_cycling_mode: {
              type: 'string',
              enum: [...CALORIE_CYCLING_MODES],
              default: 'off',
              description:
                'Calorie cycling (#2327): off keeps the same calorie goal every day; training_rest and custom spread the weekly budget over the weekdays with calorie_cycling_offsets. Applies only while exercise calories are not added back (fixed, adaptive, or adaptive full-day targets) and pauses on days a weekly goal plan sets.',
            },
            calorie_cycling_offsets: {
              type: 'array',
              items: {
                type: 'integer',
                minimum: -CALORIE_CYCLING_MAX_OFFSET,
                maximum: CALORIE_CYCLING_MAX_OFFSET,
              },
              minItems: 7,
              maxItems: 7,
              description:
                'One raw percentage per weekday, index 0 = Sunday. The server scales the pattern so the week totals the daily goal x 7 while that goal is steady, keeps cycled days at or above the safety floor, and moves carbs (fat only once a low day uses up all of its carbs). When the daily goal is already at or below the safety floor (or the floor is disabled and the pattern is even), every day stays at the daily goal.',
            },
            weekly_calorie_budget_enabled: {
              type: 'boolean',
              default: false,
              description:
                "Weekly calorie budget: each day's calorie goal moves by the week's earlier over- or under-eating (completed days only, from the day it was switched on), shared over the days left in the week (which starts on first_day_of_week) in proportion to each day's own goal, so calorie cycling keeps its high and low days. Exercise calories the adjustment mode credits count on their own day. Applies from today.",
            },
            weekly_calorie_budget_max_shift_percent: {
              type: 'integer',
              minimum: WEEKLY_CALORIE_BUDGET_MIN_SHIFT_PERCENT,
              maximum: WEEKLY_CALORIE_BUDGET_MAX_SHIFT_PERCENT,
              default: 20,
              description:
                "Largest change to a day's calorie goal from the weekly budget, as a whole % of that day's own goal. The safety floor still applies.",
            },
            exercise_macro_split_mode: {
              type: 'string',
              enum: ['goal', 'custom'],
              description:
                'How calories earned back from exercise are split across the macros (#1955), used while adjust_macros_with_exercise is on: goal scales percentage macros; custom adds the grams of exercise_macro_split on top of the day’s macros.',
            },
            exercise_macro_split: {
              type: 'array',
              items: { type: 'integer', minimum: 0, maximum: 100 },
              minItems: 3,
              maxItems: 3,
              description:
                'Protein, carbs and fat percentages of the earned-back calories. Must add up to 100.',
            },
            breastfeeding_mode: {
              type: 'string',
              enum: ['off', 'exclusive', 'partial'],
              description:
                'Extra calories while breastfeeding (#1929). Owner only.',
            },
            breastfeeding_baby_birth_date: {
              type: 'string',
              format: 'date',
              nullable: true,
              description:
                'Birth date the extra calories are worked out from. Owner only; never in goal or summary responses.',
            },
            breastfeeding_kcal_override: {
              type: 'integer',
              minimum: 0,
              maximum: 1500,
              nullable: true,
              description:
                'Own number of extra kcal per day instead of the calculated one. Owner only.',
            },
            chart_scale_mode: {
              type: 'string',
              enum: [...CHART_SCALE_MODES],
              description:
                'Date-axis layout for report charts. Time spaces points by elapsed time so gaps stay visible; point spaces entries evenly.',
            },
            calorie_burn_dedup_mode: {
              type: 'string',
              enum: [...CALORIE_BURN_DEDUP_MODES],
              description:
                'Which source counts when a SparkyFitness-logged workout and a synced wearable workout overlap: off (default, both count), prefer_wearable or prefer_sparky.',
            },
            workout_refuel_percentage: {
              type: 'integer',
              minimum: 0,
              maximum: 100,
              description:
                "Percentage of a day's logged workouts added to an adaptive calorie goal, as carbs. 0 (default) is off. Does nothing while calorie cycling is on or when the goal mode already adds exercise back.",
            },
            use_garmin_step_goal: {
              type: 'boolean',
              description:
                'Use the step goal Garmin set for each day instead of the fixed one, on days Garmin has synced one. Off by default.',
            },
            front_of_pack_region: {
              type: 'string',
              enum: [...FRONT_OF_PACK_REGIONS],
              description:
                'Which regional front-of-pack warning set food views show: none, Brazil (ANVISA), Chile or Mexico. Food responses carry every region in health_score.warnings; this only picks the one displayed.',
            },
            food_search_all_providers_default: {
              type: 'boolean',
              description:
                'When true, food search defaults to the aggregated "All Providers" mode rather than a single provider. Held separately from default_food_data_provider_id, which is a uuid and cannot store the aggregated sentinel, so the single-provider choice survives turning this off. Ignored while fewer than two food providers are active.',
            },
          },
        },
        FeatureChoicesResponse: {
          type: 'object',
          required: ['feature_choices'],
          additionalProperties: false,
          properties: {
            feature_choices: {
              type: 'object',
              required: ['web', 'mobile'],
              additionalProperties: false,
              description:
                'Optional features the person turned on or off explicitly, one map per platform: web is the website on any screen, mobile is the native app with its watch pages and widgets. A feature not listed is at its default. Read and written only through /user-preferences/features.',
              properties: {
                web: {
                  type: 'object',
                  additionalProperties: { type: 'boolean' },
                },
                mobile: {
                  type: 'object',
                  additionalProperties: { type: 'boolean' },
                },
              },
            },
          },
        },
        FeatureChoicesPlatformPatch: {
          type: 'object',
          minProperties: 1,
          maxProperties: 64,
          description:
            'true or false sets a feature, null resets it to its default; features not sent keep their value.',
          additionalProperties: { type: 'boolean', nullable: true },
        },
        OnboardingStatus: {
          type: 'object',
          properties: {
            onboarding_complete: { type: 'boolean' },
            onboarding_skipped: { type: 'boolean' },
          },
        },
        OidcProvider: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid' },
            provider_name: { type: 'string' },
            issuer: { type: 'string' },
            client_id: { type: 'string' },
            client_secret: { type: 'string' },
            redirect_uri: { type: 'string' },
            scopes: { type: 'string' },
            discovery_url: { type: 'string' },
            is_active: { type: 'boolean' },
          },
          required: [
            'provider_name',
            'issuer',
            'client_id',
            'client_secret',
            'redirect_uri',
          ],
        },
        GarminStatus: {
          type: 'object',
          properties: {
            isLinked: { type: 'boolean' },
            lastUpdated: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description:
                'When the provider row last changed. Kept for older clients; use lastSyncAt.',
            },
            lastSyncAt: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description: 'Last completed sync; null if it never synced.',
            },
            tokenExpiresAt: {
              type: 'string',
              format: 'date-time',
              nullable: true,
            },
            serviceReachable: {
              type: 'boolean',
              description:
                'Whether the Garmin microservice answered; only sent while Garmin is linked.',
            },
            message: { type: 'string' },
          },
        },
        WithingsStatus: {
          type: 'object',
          properties: {
            is_connected: { type: 'boolean' },
            last_sync_at: {
              type: 'string',
              format: 'date-time',
              nullable: true,
            },
          },
        },
        GlobalSettings: {
          type: 'object',
          properties: {
            enable_email_password_login: { type: 'boolean' },
            enable_passkey_login: { type: 'boolean' },
            enable_magic_link_login: { type: 'boolean' },
            is_oidc_active: { type: 'boolean' },
            is_mfa_mandatory: { type: 'boolean' },
            default_vision_ai_service_id: {
              type: 'string',
              format: 'uuid',
              nullable: true,
              description:
                'Global default AI service used for vision tasks (food-photo, label scan) by users on the global default. Null clears it.',
            },
          },
        },
        AppReview: {
          type: 'object',
          properties: {
            rating: { type: 'integer', minimum: 1, maximum: 5 },
            comment: { type: 'string', nullable: true },
            created_at: { type: 'string', format: 'date-time' },
          },
          required: ['rating'],
        },
        User: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              format: 'uuid',
              description: 'The unique identifier for the user.',
            },
            email: {
              type: 'string',
              format: 'email',
              description: "The user's email address.",
            },
            role: {
              type: 'string',
              enum: ['user', 'admin'],
              description: "The user's role in the system.",
            },
            is_active: {
              type: 'boolean',
              description: 'Indicates if the user account is active.',
            },
            full_name: {
              type: 'string',
              nullable: true,
              description: "The user's full name.",
            },
            created_at: {
              type: 'string',
              format: 'date-time',
              description:
                'The date and time when the user account was created.',
            },
            last_login_at: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description: "The date and time of the user's last login.",
            },
          },
          required: ['id', 'email', 'role', 'is_active'],
        },
        FitbitStatus: {
          type: 'object',
          properties: {
            isLinked: {
              type: 'boolean',
              description: 'Indicates if the user has a linked Fitbit account.',
            },
            lastSyncAt: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description:
                'The date and time of the last successful data sync.',
            },
            tokenExpiresAt: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description:
                'The date and time when the Fitbit access token expires.',
            },
          },
        },
        NutritionSummary: {
          type: 'object',
          properties: {
            total_calories: {
              type: 'number',
              description: 'Total calories consumed',
            },
            total_protein: {
              type: 'number',
              description: 'Total protein consumed in grams',
            },
            total_carbs: {
              type: 'number',
              description: 'Total carbohydrates consumed in grams',
            },
            total_fat: {
              type: 'number',
              description: 'Total fat consumed in grams',
            },
            total_dietary_fiber: {
              type: 'number',
              description: 'Total dietary fiber consumed in grams',
            },
            total_custom_nutrients: {
              type: 'object',
              additionalProperties: {
                type: 'number',
              },
              description: 'Aggregated custom nutrients values',
            },
          },
        },
        ExercisePersonalRecordItem: {
          type: 'object',
          description:
            'One best effort. sportGroup is the record boundary — efforts compete only within the same group, so a hike and a walk contend for the same walk record — while sport classifies the winning activity itself.',
          properties: {
            id: {
              type: 'string',
              description: 'Stable id in the form pr-<sportGroup>-<standard>.',
            },
            category: {
              type: 'string',
              description: 'Legacy alias of sport, retained for older clients.',
            },
            sport: {
              type: 'string',
              enum: [
                'running',
                'cycling',
                'walking',
                'hiking',
                'swimming',
                'rowing',
                'fitness_equipment',
                'strength',
                'other',
              ],
              description:
                'Canonical sport of the winning activity, named after the ANT+/FIT SDK sport enum. Descriptive only — it does not define which efforts competed for this record. Absent on servers predating per-sport records.',
            },
            sportGroup: {
              type: 'string',
              enum: ['run', 'ride', 'walk', 'swim', 'other'],
              description:
                'The record boundary: one record is kept per (sportGroup, distanceStandard) pair, and hiking folds into walk. Group by this field to render the matrix.',
            },
            sportConfidence: {
              type: 'string',
              enum: ['declared', 'inferred'],
              description:
                "declared when the sport came from the provider's own enum, inferred when it was derived from notes or the activity name.",
            },
            distanceStandard: {
              type: 'string',
              enum: [
                '1k',
                '1mi',
                '5k',
                '10k',
                '15k',
                'half_marathon',
                'marathon',
                'custom',
              ],
              description: 'Milestone distance band this record belongs to.',
            },
            label: {
              type: 'string',
              description: 'Display label, e.g. "Half Marathon (21.1 km)".',
            },
            timeBasis: {
              type: 'string',
              enum: ['best_split', 'activity_pace'],
              description:
                'How bestTimeSeconds was found. best_split: the fastest stretch of exactly the standard distance, measured inside the activity from its GPS track or distance series. activity_pace: an activity with no measured split that nearly matches the distance, scaled to it by its average pace. Absent on older servers.',
            },
            bestTimeSeconds: {
              type: 'number',
              description:
                'Time for the standard distance itself, never a longer activity total. A time faster than the sport allows (12 m/s running, 7 walking, 30 cycling, 5 swimming) never holds a record: it comes from a wrong duration or distance.',
            },
            formattedTime: {
              type: 'string',
              description: 'e.g. "1:42:15".',
            },
            avgPaceSecondsPerKm: { type: 'number' },
            formattedPace: {
              type: 'string',
              description: 'e.g. "4:50 /km" or "7:47 /mi".',
            },
            activityId: { type: 'string' },
            activityName: { type: 'string' },
            achievedAt: {
              type: 'string',
              description: 'Calendar day the record was set (YYYY-MM-DD).',
            },
          },
        },
        ExercisePRMatrixResponse: {
          type: 'object',
          properties: {
            cardioPRs: {
              type: 'array',
              description:
                'One entry per (sportGroup, distance standard) pair, ordered by sport group then distance.',
              items: {
                $ref: '#/components/schemas/ExercisePersonalRecordItem',
              },
            },
            strength1RMs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  exerciseName: { type: 'string' },
                  estimatedOneRMKg: { type: 'number' },
                  weightKg: { type: 'number' },
                  reps: { type: 'number' },
                  achievedAt: { type: 'string' },
                },
              },
            },
          },
        },
        MatchedCourseGroup: {
          type: 'object',
          description:
            'A repeated route, grouped by activity name, with its recent runs of that course.',
          properties: {
            courseId: { type: 'string' },
            courseName: { type: 'string' },
            category: {
              type: 'string',
              description: 'Raw entry category as stored.',
            },
            sport: {
              type: 'string',
              enum: [
                'running',
                'cycling',
                'walking',
                'hiking',
                'swimming',
                'rowing',
                'fitness_equipment',
                'strength',
                'other',
              ],
              description:
                'Sport derived from the course name and category. Absent on servers predating per-sport records.',
            },
            totalDistanceMeters: { type: 'number' },
            avgDistanceFormatted: { type: 'number' },
            activityCount: { type: 'number' },
            bestTimeSeconds: { type: 'number' },
            bestPaceFormatted: { type: 'string' },
            recentActivities: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  activityId: { type: 'string' },
                  activityName: { type: 'string' },
                  entryDate: { type: 'string' },
                  durationMinutes: { type: 'number' },
                  avgPaceFormatted: { type: 'string' },
                  avgHeartRate: { type: 'number', nullable: true },
                },
              },
            },
          },
        },
        MatchedCoursesResponse: {
          type: 'object',
          properties: {
            courses: {
              type: 'array',
              items: { $ref: '#/components/schemas/MatchedCourseGroup' },
            },
          },
        },
        BestEffortsResponse: {
          type: 'object',
          required: ['efforts', 'runsAnalyzed', 'truncated'],
          properties: {
            efforts: {
              type: 'array',
              items: {
                type: 'object',
                required: [
                  'id',
                  'distanceMeters',
                  'seconds',
                  'activityId',
                  'activityName',
                  'achievedAt',
                  'startMeters',
                  'endMeters',
                ],
                properties: {
                  id: {
                    type: 'string',
                    enum: ['1k', '1mi', '5k', '10k', 'half_marathon'],
                  },
                  distanceMeters: { type: 'number' },
                  seconds: { type: 'number' },
                  activityId: { type: 'string' },
                  activityName: { type: 'string' },
                  achievedAt: { type: 'string', description: 'YYYY-MM-DD' },
                  startMeters: { type: 'number' },
                  endMeters: { type: 'number' },
                },
              },
            },
            runsAnalyzed: { type: 'number' },
            truncated: { type: 'boolean' },
          },
        },
      },
    },
    paths: {
      '/admin/auth/settings/mfa-mandatory': {
        get: {
          tags: ['Identity & Security'],
          summary: 'Get global MFA mandatory setting',
          description:
            'Retrieves the current global setting for mandatory Multi-Factor Authentication. Requires admin privileges.',
          security: [{ cookieAuth: [] }],
          responses: {
            200: {
              description: 'Successfully retrieved MFA mandatory setting.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      isMfaMandatory: {
                        type: 'boolean',
                        description: 'Indicates if MFA is globally mandatory.',
                      },
                    },
                  },
                },
              },
            },
            401: {
              description:
                'Unauthorized: Authentication token missing or invalid.',
            },
            403: {
              description: 'Forbidden: User does not have admin privileges.',
            },
            500: { description: 'Internal Server Error.' },
          },
        },
        put: {
          tags: ['Identity & Security'],
          summary: 'Update global MFA mandatory setting',
          description:
            'Updates the global setting for mandatory Multi-Factor Authentication. Requires admin privileges.',
          security: [{ cookieAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    isMfaMandatory: {
                      type: 'boolean',
                      description:
                        'New value for the global MFA mandatory setting.',
                    },
                  },
                  required: ['isMfaMandatory'],
                },
              },
            },
          },
          responses: {
            200: {
              description: 'Global MFA mandatory setting updated successfully.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      message: {
                        type: 'string',
                        example:
                          'Global MFA mandatory setting updated to true.',
                      },
                    },
                  },
                },
              },
            },
            400: { description: 'Bad Request: Invalid input data.' },
            401: {
              description:
                'Unauthorized: Authentication token missing or invalid.',
            },
            403: {
              description: 'Forbidden: User does not have admin privileges.',
            },
            500: { description: 'Internal Server Error.' },
          },
        },
      },
      '/admin/auth/users/{userId}/mfa/reset': {
        post: {
          tags: ['Identity & Security'],
          summary: "Reset a user's MFA",
          description:
            'Allows an administrator to reset Multi-Factor Authentication for a specific user. Requires admin privileges.',
          security: [{ cookieAuth: [] }],
          parameters: [
            {
              in: 'path',
              name: 'userId',
              required: true,
              schema: {
                type: 'string',
                format: 'uuid',
              },
              description:
                'The unique identifier of the user whose MFA is to be reset.',
            },
          ],
          responses: {
            200: {
              description: 'User MFA reset successfully.',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      message: {
                        type: 'string',
                        example: 'MFA for user {userId} has been reset.',
                      },
                    },
                  },
                },
              },
            },
            401: {
              description:
                'Unauthorized: Authentication token missing or invalid.',
            },
            403: {
              description: 'Forbidden: User does not have admin privileges.',
            },
            404: { description: 'Not Found: User not found.' },
            500: { description: 'Internal Server Error.' },
          },
        },
      },
    },
    security: [
      {
        cookieAuth: [],
      },
      {
        apiKeyAuth: [],
      },
    ],
    tags: [
      {
        name: 'Identity & Security',
        description:
          'User authentication, registration, profile management, MFA, and access control.',
      },
      {
        name: 'Nutrition & Meals',
        description:
          'Food database, diary logging, meal planning, and nutritional preferences.',
      },
      {
        name: 'Fitness & Workouts',
        description:
          'Exercise database, workout presets, plan templates, and activity logging.',
      },
      {
        name: 'Wellness & Metrics',
        description:
          'Health metrics tracking (weight, measurements, sleep, mood) and fasting.',
      },
      {
        name: 'Goals & Personalization',
        description:
          'Personal goal setting, goal presets, and application preferences.',
      },
      {
        name: 'External Integrations',
        description:
          'Third-party service connections (Garmin, Withings, OIDC, etc.).',
      },
      {
        name: 'System & Admin',
        description:
          'System configuration, administrative tasks, backups, reviews, and versioning.',
      },
      {
        name: 'AI & Insights',
        description:
          'AI-powered chat assistance, reports, trends, and analytical insights.',
      },
    ],
  },
  apis: swaggerScanPaths, // Paths to files containing OpenAPI definitions
};
const specs = swaggerJsdoc(options);

// Post-process OpenAPI spec to clean up UI:
// Replace 'cookieAuth' with 'apiKeyAuth' in all route operations and clean up security definitions.
if (specs) {
  // 1. Rewrite path security requirements
  if (specs.paths) {
    for (const pathKey of Object.keys(specs.paths)) {
      const pathItem = specs.paths[pathKey];
      if (pathItem && typeof pathItem === 'object') {
        for (const method of Object.keys(pathItem)) {
          const operation = pathItem[method];
          if (
            operation &&
            typeof operation === 'object' &&
            Array.isArray(operation.security)
          ) {
            const hasCookieAuth = operation.security.some(
              (s: any) =>
                s && typeof s === 'object' && s.cookieAuth !== undefined
            );
            if (hasCookieAuth) {
              operation.security = operation.security.filter(
                (s: any) =>
                  !s || typeof s !== 'object' || s.cookieAuth === undefined
              );
              const hasApiKeyAuth = operation.security.some(
                (s: any) =>
                  s && typeof s === 'object' && s.apiKeyAuth !== undefined
              );
              if (!hasApiKeyAuth) {
                operation.security.push({ apiKeyAuth: [] });
              }
            }
          }
        }
      }
    }
  }

  // 2. Remove cookieAuth from global security defaults
  if (Array.isArray(specs.security)) {
    specs.security = specs.security.filter(
      (s: any) => !s || typeof s !== 'object' || s.cookieAuth === undefined
    );
    const hasApiKeyAuth = specs.security.some(
      (s: any) => s && typeof s === 'object' && s.apiKeyAuth !== undefined
    );
    if (!hasApiKeyAuth) {
      specs.security.push({ apiKeyAuth: [] });
    }
  }

  // 3. Remove cookieAuth from components.securitySchemes
  if (specs.components && specs.components.securitySchemes) {
    delete specs.components.securitySchemes.cookieAuth;
  }
}

export default specs;
