import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useActiveUser } from '@/contexts/ActiveUserContext';

export interface ShareChoice {
  id: string;
  label: string;
  render: (close: () => void) => ReactNode;
}

/** A Share button for a screen that has more than one thing to share. */
export function ShareMenu({ choices }: { choices: ShareChoice[] }) {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const [open, setOpen] = useState<string | null>(null);
  if (isActingOnBehalf) return null;
  const chosen = choices.find((choice) => choice.id === open);
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm">
            <Share2 className="mr-1.5 h-4 w-4" />
            {t('share.title', 'Share')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {choices.map((choice) => (
            <DropdownMenuItem
              key={choice.id}
              onSelect={() => setOpen(choice.id)}
            >
              {choice.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {chosen?.render(() => setOpen(null))}
    </>
  );
}
