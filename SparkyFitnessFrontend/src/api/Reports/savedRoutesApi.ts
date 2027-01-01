import {
  routeSchema,
  routeSummarySchema,
  type Route,
  type RouteSummary,
} from '@workspace/shared';
import { apiCall } from '@/api/api';

/** The person's saved routes, read only: they are made in the mobile app. */
export const getSavedRoutes = async (): Promise<RouteSummary[]> => {
  const { routes } = await apiCall('/v2/routes', {
    method: 'GET',
    suppressErrorToast: true,
  });
  return routeSummarySchema.array().parse(routes);
};

export const getSavedRoute = async (id: string): Promise<Route> => {
  const { route } = await apiCall(`/v2/routes/${id}`, {
    method: 'GET',
    suppressErrorToast: true,
  });
  return routeSchema.parse(route);
};
