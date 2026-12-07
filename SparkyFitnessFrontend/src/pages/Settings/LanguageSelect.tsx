import { useState, useMemo, useRef, useEffect } from 'react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ChevronsUpDown, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import {
  getLanguageDisplayName,
  getSupportedLanguages,
  matchesLanguageQuery,
} from '@/utils/languageUtils';

interface LanguageSelectProps {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
}

/**
 * Searchable language selector matching native display names, English names,
 * and BCP-47 language codes.
 */
export const LanguageSelect = ({
  id = 'language',
  value,
  onValueChange,
}: LanguageSelectProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const languages = useMemo(() => getSupportedLanguages(), []);

  const filtered = useMemo(
    () =>
      languages.filter((langCode) => matchesLanguageQuery(langCode, search)),
    [languages, search]
  );

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setSearch('');
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className="truncate">
            {value
              ? getLanguageDisplayName(value)
              : t('settings.preferences.selectLanguage', 'Select language...')}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
      >
        <div className="p-2">
          <Input
            ref={inputRef}
            placeholder={t(
              'settings.preferences.searchLanguages',
              'Search languages...'
            )}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8"
          />
        </div>
        <div className="max-h-60 overflow-y-auto px-1 pb-1">
          {filtered.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              {t('settings.preferences.noLanguageFound', 'No language found.')}
            </div>
          ) : (
            filtered.map((langCode) => (
              <button
                key={langCode}
                type="button"
                className={cn(
                  'relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground',
                  value === langCode && 'bg-accent text-accent-foreground'
                )}
                onClick={() => {
                  onValueChange(langCode);
                  handleOpenChange(false);
                }}
              >
                <Check
                  className={cn(
                    'mr-2 h-4 w-4 shrink-0',
                    value === langCode ? 'opacity-100' : 'opacity-0'
                  )}
                />
                <span className="truncate">
                  {getLanguageDisplayName(langCode)}
                </span>
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
};
