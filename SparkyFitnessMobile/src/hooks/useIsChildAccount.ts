import { useQuery } from '@tanstack/react-query';
import { fetchChildAccounts } from '../services/api/accountApi';
import { childAccountsQueryKey } from './queryKeys';

/**
 * Whether the signed-in account has parents. False while unknown, and on a
 * server without child accounts.
 */
export function useIsChildAccount(): boolean {
  const query = useQuery({
    queryKey: childAccountsQueryKey,
    queryFn: fetchChildAccounts,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return query.data?.isChild === true;
}
