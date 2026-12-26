import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Asks for the signed-in person's password before a sensitive change.
 * `askPassword` resolves with what was typed (empty for single sign-on
 * accounts, which the server checks by how recent the sign-in is), or null when
 * they close the dialog.
 */
export function usePasswordConfirm() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const resolver = useRef<((value: string | null) => void) | null>(null);

  const finish = (value: string | null) => {
    resolver.current?.(value);
    resolver.current = null;
    setOpen(false);
    setPassword('');
  };

  const askPassword = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        resolver.current = resolve;
        setPassword('');
        setOpen(true);
      }),
    []
  );

  const passwordDialog = (
    <Dialog open={open} onOpenChange={(next) => !next && finish(null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('account.confirm.title', 'Confirm it is you')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'account.confirm.description',
              'Enter your password. If you sign in with single sign-on, leave it empty; you need to have signed in within the last 15 minutes.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            finish(password);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="confirm-password">
              {t('account.confirm.password', 'Password')}
            </Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => finish(null)}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button type="submit">
              {t('account.confirm.continue', 'Continue')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );

  return { askPassword, passwordDialog };
}
