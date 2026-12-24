import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  Save,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS,
  type CustomFoodSourceConfig,
  type CustomFoodSourceFieldMapKey,
  type CustomFoodSourceTestResponse,
} from '@workspace/shared';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  useCustomFoodSourceSettingsQuery,
  useDeleteCustomFoodSourceMutation,
  useSaveCustomFoodSourceMutation,
  useTestCustomFoodSourceMutation,
} from '@/hooks/Admin/useCustomFoodSource';

interface HeaderRow {
  id: number;
  key: string;
  value: string;
}

type FieldMapForm = Record<CustomFoodSourceFieldMapKey, string>;

interface FormState {
  name: string;
  searchUrlTemplate: string;
  method: 'GET' | 'POST';
  bodyTemplate: string;
  resultsPath: string;
  nutritionBasis: 'perServing' | 'per100g';
  headers: HeaderRow[];
  fieldMap: FieldMapForm;
}

const FIELD_DEFAULTS: Record<
  CustomFoodSourceFieldMapKey,
  { labelKey: string; label: string; placeholder: string }
> = {
  id: {
    labelKey: 'admin.customFoodSource.fieldId',
    label: 'ID',
    placeholder: 'id',
  },
  name: {
    labelKey: 'admin.customFoodSource.fieldName',
    label: 'Name',
    placeholder: 'name',
  },
  brand: {
    labelKey: 'admin.customFoodSource.fieldBrand',
    label: 'Brand',
    placeholder: 'brand',
  },
  calories: {
    labelKey: 'admin.customFoodSource.fieldCalories',
    label: 'Calories',
    placeholder: 'calories',
  },
  protein: {
    labelKey: 'admin.customFoodSource.fieldProtein',
    label: 'Protein',
    placeholder: 'protein',
  },
  carbs: {
    labelKey: 'admin.customFoodSource.fieldCarbs',
    label: 'Carbs',
    placeholder: 'carbs',
  },
  fat: {
    labelKey: 'admin.customFoodSource.fieldFat',
    label: 'Fat',
    placeholder: 'fat',
  },
  fiber: {
    labelKey: 'admin.customFoodSource.fieldFiber',
    label: 'Fiber',
    placeholder: 'fiber',
  },
  sugar: {
    labelKey: 'admin.customFoodSource.fieldSugar',
    label: 'Sugar',
    placeholder: 'sugar',
  },
  servingSize: {
    labelKey: 'admin.customFoodSource.fieldServingSize',
    label: 'Serving size',
    placeholder: 'serving_size',
  },
  servingUnit: {
    labelKey: 'admin.customFoodSource.fieldServingUnit',
    label: 'Serving unit',
    placeholder: 'serving_unit',
  },
};

function emptyFieldMap(): FieldMapForm {
  const result = {} as FieldMapForm;
  for (const key of CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS) result[key] = '';
  return result;
}

function formFromConfig(config: CustomFoodSourceConfig | null): FormState {
  const fieldMap = emptyFieldMap();
  if (config?.fieldMap) {
    for (const key of CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS) {
      fieldMap[key] = config.fieldMap[key] ?? '';
    }
  }
  const headers: HeaderRow[] = Object.entries(config?.headers ?? {}).map(
    ([key, value], index) => ({ id: index + 1, key, value })
  );
  return {
    name: config?.name ?? '',
    searchUrlTemplate: config?.searchUrlTemplate ?? '',
    method: config?.method === 'POST' ? 'POST' : 'GET',
    bodyTemplate: config?.bodyTemplate ?? '',
    resultsPath: config?.resultsPath ?? '',
    nutritionBasis:
      config?.nutritionBasis === 'per100g' ? 'per100g' : 'perServing',
    headers,
    fieldMap,
  };
}

function toConfig(form: FormState): CustomFoodSourceConfig {
  const headers: Record<string, string> = {};
  for (const row of form.headers) {
    const key = row.key.trim();
    if (!key) continue;
    headers[key] = row.value;
  }
  const fieldMap: NonNullable<CustomFoodSourceConfig['fieldMap']> = {};
  for (const key of CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS) {
    const value = form.fieldMap[key].trim();
    if (value) fieldMap[key] = value;
  }
  const config: CustomFoodSourceConfig = {
    name: form.name.trim(),
    searchUrlTemplate: form.searchUrlTemplate.trim(),
    method: form.method,
    resultsPath: form.resultsPath.trim(),
    fieldMap,
    nutritionBasis: form.nutritionBasis,
  };
  if (Object.keys(headers).length > 0) config.headers = headers;
  if (form.bodyTemplate.trim()) config.bodyTemplate = form.bodyTemplate;
  return config;
}

interface CustomFoodSourceFormProps {
  initialConfig: CustomFoodSourceConfig | null;
  initialUpdatedAt: string | null;
  configured: boolean;
}

const CustomFoodSourceForm = ({
  initialConfig,
  initialUpdatedAt,
  configured,
}: CustomFoodSourceFormProps) => {
  const { t } = useTranslation();
  const headerIdRef = useRef(
    Object.keys(initialConfig?.headers ?? {}).length + 1
  );
  const nextHeaderId = () => {
    const id = headerIdRef.current;
    headerIdRef.current += 1;
    return id;
  };

  const [form, setForm] = useState<FormState>(() =>
    formFromConfig(initialConfig)
  );
  const [mappingOpen, setMappingOpen] = useState(false);
  const [sampleQuery, setSampleQuery] = useState('apple');
  const [preview, setPreview] = useState<CustomFoodSourceTestResponse | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = useState(false);

  const saveMutation = useSaveCustomFoodSourceMutation();

  const testMutation = useTestCustomFoodSourceMutation((result) =>
    setPreview(result)
  );

  const deleteMutation = useDeleteCustomFoodSourceMutation(() => {
    setPreview(null);
    setConfirmDelete(false);
  });

  const nameInvalid = form.name.trim().length === 0;
  const urlInvalid =
    form.searchUrlTemplate.trim().length === 0 ||
    !form.searchUrlTemplate.includes('{{query}}');
  const formInvalid = nameInvalid || urlInvalid;
  const busy = saveMutation.isPending || testMutation.isPending;

  const updateHeader = (id: number, patch: Partial<HeaderRow>) => {
    setForm((prev) => ({
      ...prev,
      headers: prev.headers.map((row) =>
        row.id === id ? { ...row, ...patch } : row
      ),
    }));
  };

  const removeHeader = (id: number) => {
    setForm((prev) => ({
      ...prev,
      headers: prev.headers.filter((row) => row.id !== id),
    }));
  };

  const addHeader = () => {
    setForm((prev) => ({
      ...prev,
      headers: [...prev.headers, { id: nextHeaderId(), key: '', value: '' }],
    }));
  };

  const configForRequest = (): CustomFoodSourceConfig => ({
    ...toConfig(form),
    ...(initialUpdatedAt ? { baseUpdatedAt: initialUpdatedAt } : {}),
  });

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (formInvalid || busy) return;
    setPreview(null);
    saveMutation.mutate(configForRequest());
  };

  const handleTest = () => {
    if (formInvalid || busy) return;
    testMutation.mutate({
      sampleQuery: sampleQuery.trim() || 'apple',
      config: configForRequest(),
    });
  };

  const displayedError =
    saveMutation.error instanceof Error
      ? saveMutation.error.message
      : testMutation.error instanceof Error
        ? testMutation.error.message
        : deleteMutation.error instanceof Error
          ? deleteMutation.error.message
          : null;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="custom-food-source-name">
            {t('admin.customFoodSource.name', 'Display name')}
          </Label>
          <Input
            id="custom-food-source-name"
            value={form.name}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, name: event.target.value }))
            }
            placeholder="My Food Database"
            autoComplete="off"
          />
          {nameInvalid && (
            <p className="text-xs text-destructive">
              {t(
                'admin.customFoodSource.nameRequired',
                'Enter a display name.'
              )}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="custom-food-source-url">
            {t('admin.customFoodSource.searchUrl', 'Search URL template')}
          </Label>
          <Input
            id="custom-food-source-url"
            value={form.searchUrlTemplate}
            onChange={(event) =>
              setForm((prev) => ({
                ...prev,
                searchUrlTemplate: event.target.value,
              }))
            }
            placeholder="https://example.com/api/foods?q={{query}}"
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'admin.customFoodSource.searchUrlHint',
              'Use an http(s) URL and include the double-brace query placeholder for the search text:'
            )}{' '}
            <code className="font-mono">{'{{query}}'}</code>
          </p>
          {urlInvalid && (
            <p className="text-xs text-destructive">
              {t(
                'admin.customFoodSource.urlRequired',
                'Enter an http(s) URL template that includes the query placeholder.'
              )}
            </p>
          )}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="custom-food-source-method">
            {t('admin.customFoodSource.method', 'HTTP method')}
          </Label>
          <Select
            value={form.method}
            onValueChange={(value) =>
              setForm((prev) => ({
                ...prev,
                method: value === 'POST' ? 'POST' : 'GET',
              }))
            }
          >
            <SelectTrigger
              id="custom-food-source-method"
              aria-label={t('admin.customFoodSource.method', 'HTTP method')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="GET">GET</SelectItem>
              <SelectItem value="POST">POST</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="custom-food-source-basis">
            {t('admin.customFoodSource.nutritionBasis', 'Nutrition basis')}
          </Label>
          <Select
            value={form.nutritionBasis}
            onValueChange={(value) =>
              setForm((prev) => ({
                ...prev,
                nutritionBasis: value === 'per100g' ? 'per100g' : 'perServing',
              }))
            }
          >
            <SelectTrigger
              id="custom-food-source-basis"
              aria-label={t(
                'admin.customFoodSource.nutritionBasis',
                'Nutrition basis'
              )}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="perServing">
                {t('admin.customFoodSource.perServing', 'Per serving')}
              </SelectItem>
              <SelectItem value="per100g">
                {t('admin.customFoodSource.per100g', 'Per 100 g')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {form.method === 'POST' && (
        <div className="space-y-2">
          <Label htmlFor="custom-food-source-body">
            {t(
              'admin.customFoodSource.bodyTemplate',
              'Request body template (POST)'
            )}
          </Label>
          <Textarea
            id="custom-food-source-body"
            value={form.bodyTemplate}
            onChange={(event) =>
              setForm((prev) => ({
                ...prev,
                bodyTemplate: event.target.value,
              }))
            }
            placeholder={'{"query":"{{query}}"}'}
            className="font-mono text-xs"
          />
          <p className="text-xs text-muted-foreground">
            {t(
              'admin.customFoodSource.bodyTemplateHint',
              'Optional JSON body for POST requests. The query placeholder is replaced with the URL-encoded search text.'
            )}
          </p>
        </div>
      )}

      <div className="space-y-2 rounded-md border p-3">
        <div className="flex items-center justify-between gap-2">
          <Label>{t('admin.customFoodSource.headers', 'Headers')}</Label>
          <Button type="button" variant="outline" size="sm" onClick={addHeader}>
            <Plus className="h-4 w-4" />
            {t('admin.customFoodSource.addHeader', 'Add header')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t(
            'admin.customFoodSource.savedMasked',
            'Saved header values are hidden. Leave them unchanged to keep them, or replace them to change the secret.'
          )}
        </p>
        {form.headers.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {t('admin.customFoodSource.noHeaders', 'No custom headers.')}
          </p>
        )}
        {form.headers.map((row) => (
          <div key={row.id} className="flex items-center gap-2">
            <Input
              value={row.key}
              onChange={(event) =>
                updateHeader(row.id, { key: event.target.value })
              }
              placeholder={t(
                'admin.customFoodSource.headerName',
                'Header name'
              )}
              aria-label={t('admin.customFoodSource.headerName', 'Header name')}
              autoComplete="off"
            />
            <Input
              type="password"
              value={row.value}
              onChange={(event) =>
                updateHeader(row.id, { value: event.target.value })
              }
              placeholder={t(
                'admin.customFoodSource.headerValue',
                'Header value'
              )}
              aria-label={t(
                'admin.customFoodSource.headerValue',
                'Header value'
              )}
              autoComplete="new-password"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => removeHeader(row.id)}
              aria-label={t(
                'admin.customFoodSource.removeHeader',
                'Remove header'
              )}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        ))}
      </div>

      <Collapsible open={mappingOpen} onOpenChange={setMappingOpen}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm">
            {mappingOpen ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
            {t('admin.customFoodSource.responseMapping', 'Response mapping')}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 pt-3">
          <div className="space-y-2">
            <Label htmlFor="custom-food-source-results-path">
              {t('admin.customFoodSource.resultsPath', 'Results path')}
            </Label>
            <Input
              id="custom-food-source-results-path"
              value={form.resultsPath}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  resultsPath: event.target.value,
                }))
              }
              placeholder="data.items"
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              {t(
                'admin.customFoodSource.resultsPathHint',
                'Dot-path to the results array. Leave empty for a root array or a top-level "items" array.'
              )}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {CUSTOM_FOOD_SOURCE_FIELD_MAP_KEYS.map((key) => {
              const meta = FIELD_DEFAULTS[key];
              const inputId = `custom-food-source-field-${key}`;
              return (
                <div key={key} className="space-y-1">
                  <Label htmlFor={inputId}>
                    {t(meta.labelKey, meta.label)}
                  </Label>
                  <Input
                    id={inputId}
                    value={form.fieldMap[key]}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        fieldMap: {
                          ...prev.fieldMap,
                          [key]: event.target.value,
                        },
                      }))
                    }
                    placeholder={meta.placeholder}
                    autoComplete="off"
                  />
                </div>
              );
            })}
          </div>
        </CollapsibleContent>
      </Collapsible>

      <div className="flex flex-wrap items-end gap-2 border-t pt-4">
        <div className="space-y-1">
          <Label htmlFor="custom-food-source-sample-query">
            {t('admin.customFoodSource.sampleQuery', 'Sample search')}
          </Label>
          <Input
            id="custom-food-source-sample-query"
            value={sampleQuery}
            onChange={(event) => setSampleQuery(event.target.value)}
            className="w-48"
            autoComplete="off"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={handleTest}
          disabled={formInvalid || busy}
        >
          <Search className="h-4 w-4" />
          {testMutation.isPending
            ? t('admin.customFoodSource.testing', 'Testing...')
            : t('admin.customFoodSource.testSearch', 'Test Search')}
        </Button>
        <Button type="submit" disabled={formInvalid || busy}>
          <Save className="h-4 w-4" />
          {saveMutation.isPending
            ? t('admin.customFoodSource.saving', 'Saving...')
            : t('admin.customFoodSource.save', 'Save')}
        </Button>
        {configured && (
          <div className="ml-auto flex items-center gap-2">
            {!confirmDelete ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setConfirmDelete(true)}
                disabled={busy}
              >
                <Trash2 className="h-4 w-4" />
                {t('admin.customFoodSource.delete', 'Remove source')}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => deleteMutation.mutate()}
                  disabled={deleteMutation.isPending}
                >
                  {t('admin.customFoodSource.confirmDelete', 'Confirm remove')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setConfirmDelete(false)}
                >
                  {t('admin.customFoodSource.cancel', 'Cancel')}
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      {displayedError && (
        <p role="alert" className="text-sm text-destructive">
          {displayedError}
        </p>
      )}

      {preview && (
        <div
          className="space-y-2 rounded-md border p-3"
          aria-label={t('admin.customFoodSource.previewTitle', 'Preview')}
        >
          <h4 className="font-medium">
            {t('admin.customFoodSource.previewTitle', 'Preview')}
          </h4>
          <p className="text-sm text-muted-foreground">
            {t(
              'admin.customFoodSource.previewSummary',
              '{{raw}} items returned, {{mapped}} mapped, {{skipped}} skipped.',
              {
                raw: preview.rawItemCount,
                mapped: preview.mappedCount,
                skipped: preview.skippedCount,
              }
            )}
          </p>
          {preview.warnings.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-amber-600 dark:text-amber-400">
              {preview.warnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          )}
          {preview.results.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(
                'admin.customFoodSource.noResults',
                'No matching foods were returned.'
              )}
            </p>
          ) : (
            <ul className="divide-y">
              {preview.results.map((food, index) => {
                const variant = food.default_variant;
                return (
                  <li
                    key={`${food.provider_external_id ?? food.name}-${index}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                  >
                    <span>
                      <span className="font-medium">{food.name}</span>
                      {food.brand ? (
                        <span className="text-muted-foreground">
                          {' '}
                          · {food.brand}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {`${variant.calories} kcal · ${variant.serving_size} ${variant.serving_unit} · P ${variant.protein} g · C ${variant.carbs} g · F ${variant.fat} g`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </form>
  );
};

export const CustomFoodSourceSettings = () => {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useCustomFoodSourceSettingsQuery();
  const [openItem, setOpenItem] = useState('');

  const formKey = data
    ? `${data.configured ? 'configured' : 'empty'}-${data.updatedAt ?? ''}`
    : 'initial';

  return (
    <Accordion
      type="single"
      collapsible
      className="w-full"
      value={openItem}
      onValueChange={setOpenItem}
    >
      <AccordionItem
        value="custom-food-source-settings"
        className="border rounded-lg"
      >
        <AccordionTrigger
          className="flex items-center gap-2 p-4 hover:no-underline"
          description={t(
            'admin.customFoodSource.description',
            'Configure one instance-wide HTTP/JSON food search source for everyone. Only admins can change it.'
          )}
        >
          <UtensilsCrossed className="h-5 w-5" aria-hidden />
          {t('admin.customFoodSource.title', 'Custom Food Source')}
          {data?.configured && (
            <Badge variant="secondary">
              {t('admin.customFoodSource.configured', 'Active')}
            </Badge>
          )}
        </AccordionTrigger>
        {/* Kept mounted so closing the section keeps unsaved edits. */}
        <AccordionContent
          forceMount
          className={cn('p-4 pt-0 space-y-4', !openItem && 'hidden')}
        >
          {isLoading && (
            <p className="text-sm text-muted-foreground">
              {t('admin.customFoodSource.loading', 'Loading...')}
            </p>
          )}

          {isError && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'admin.customFoodSource.loadError',
                'Could not load the custom food source.'
              )}
            </p>
          )}

          {!isLoading && !isError && data && (
            <CustomFoodSourceForm
              key={formKey}
              initialConfig={data.config}
              initialUpdatedAt={data.updatedAt}
              configured={data.configured}
            />
          )}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
};
