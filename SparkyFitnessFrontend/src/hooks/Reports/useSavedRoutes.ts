import { useQuery } from '@tanstack/react-query';
import { reportKeys } from '@/api/keys/reports';
import { getSavedRoute, getSavedRoutes } from '@/api/Reports/savedRoutesApi';
import { useAuth } from '@/hooks/useAuth';

export const useSavedRoutes = () => {
  const userId = useAuth().user?.activeUserId;
  return useQuery({
    queryKey: reportKeys.savedRoutes(userId),
    queryFn: getSavedRoutes,
  });
};

export const useSavedRoute = (id: string | null) => {
  const userId = useAuth().user?.activeUserId;
  return useQuery({
    queryKey: reportKeys.savedRoute(id ?? '', userId),
    queryFn: () => getSavedRoute(id!),
    enabled: id !== null,
  });
};
