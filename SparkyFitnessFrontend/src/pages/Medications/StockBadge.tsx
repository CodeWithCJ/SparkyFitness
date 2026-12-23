import { useTranslation } from 'react-i18next';
import type { StockLevel } from '@workspace/shared';
import { Badge } from '@/components/ui/badge';

/** "Low stock" / "Out of stock"; nothing while there is enough. */
export default function StockBadge({ level }: { level: StockLevel }) {
  const { t } = useTranslation();
  if (level === 'ok') return null;
  return (
    <Badge
      variant={level === 'out' ? 'destructive' : 'outline'}
      className="shrink-0 text-[10px]"
    >
      {level === 'out'
        ? t('medications.stock.out', 'Out of stock')
        : t('medications.stock.low', 'Low stock')}
    </Badge>
  );
}
