import { useTranslation } from 'react-i18next';
import SettingsRow, { SettingsRowGroup } from '../../../SettingsRow';
import Switch from '../../../ui/Switch';
import type { DashboardEditorProps } from '../defineDashboardCard';
import type { SampleChartSettings } from './index';

export default function SampleChartEditor({
  settings,
  onChange,
}: DashboardEditorProps<SampleChartSettings>) {
  const { t } = useTranslation();
  const line = t('dashboardPages.line', { defaultValue: 'Line chart' });
  const values = t('dashboardPages.values', { defaultValue: 'Show values' });
  const labels = t('dashboardPages.labels', { defaultValue: 'Show labels' });
  return (
    <SettingsRowGroup
      title={t('dashboardPages.presentation', {
        defaultValue: 'Chart display',
      })}
    >
      <SettingsRow
        title={line}
        rightAccessory={
          <Switch
            accessibilityLabel={line}
            value={settings.display === 'line'}
            onValueChange={(enabled) =>
              onChange({ ...settings, display: enabled ? 'line' : 'bars' })
            }
          />
        }
      />
      <SettingsRow
        title={values}
        rightAccessory={
          <Switch
            accessibilityLabel={values}
            value={settings.values}
            onValueChange={(enabled) =>
              onChange({ ...settings, values: enabled })
            }
          />
        }
      />
      <SettingsRow
        title={labels}
        rightAccessory={
          <Switch
            accessibilityLabel={labels}
            value={settings.labels}
            onValueChange={(enabled) =>
              onChange({ ...settings, labels: enabled })
            }
          />
        }
      />
    </SettingsRowGroup>
  );
}
