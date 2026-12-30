import { getFoodProviderMetadata } from '@workspace/shared';
import { cn } from '@/lib/utils';

interface FoodSourceCreditProps {
  providerType?: string | null;
  className?: string;
}

/**
 * The linked credit a food provider asks for wherever its nutrition data is
 * shown (#4628). Renders nothing for the other providers.
 */
const FoodSourceCredit = ({
  providerType,
  className,
}: FoodSourceCreditProps) => {
  const credit = getFoodProviderMetadata(providerType)?.nutritionCredit;
  if (!credit) return null;
  return (
    <a
      href={credit.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'block w-fit text-xs text-primary underline underline-offset-2',
        className
      )}
      // The food card around it is clickable; don't also select or open the
      // food.
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {credit.text}
    </a>
  );
};

export default FoodSourceCredit;
