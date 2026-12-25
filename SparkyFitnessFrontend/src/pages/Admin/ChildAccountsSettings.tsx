import { Baby } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useSettings, useUpdateSettings } from '@/hooks/Admin/useSettings';

/** The server-wide child accounts switch (`enable_child_accounts`, off by default). */
export const ChildAccountsSettings = () => {
  const { t } = useTranslation();
  const { data: settings, isLoading } = useSettings();
  const { mutate: updateSettings, isPending } = useUpdateSettings();

  if (isLoading || !settings) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Baby className="h-5 w-5" aria-hidden />
          {t('admin.childAccounts.title', 'Child accounts')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="enable-child-accounts">
            {t('admin.childAccounts.label', 'Allow new child accounts')}
          </Label>
          <Switch
            id="enable-child-accounts"
            checked={settings.enable_child_accounts === true}
            disabled={isPending}
            onCheckedChange={(enabled) =>
              updateSettings({ ...settings, enable_child_accounts: enabled })
            }
            aria-describedby="enable-child-accounts-help"
          />
        </div>
        <p
          id="enable-child-accounts-help"
          className="text-sm text-muted-foreground"
        >
          {t(
            'admin.childAccounts.help',
            "Off by default. Turning this off stops new child accounts and new parents. Existing child accounts and their parents keep working. Accepting children's accounts can carry legal duties, such as COPPA or GDPR, for whoever runs the server."
          )}
        </p>
      </CardContent>
    </Card>
  );
};
