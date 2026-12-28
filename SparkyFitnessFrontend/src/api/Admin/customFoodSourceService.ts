import { apiCall } from '@/api/api';
import type {
  CustomFoodSourceConfig,
  CustomFoodSourceConfigResponse,
  CustomFoodSourceTestRequest,
  CustomFoodSourceTestResponse,
} from '@workspace/shared';

const BASE_PATH = '/admin/custom-food-source';

export const getCustomFoodSourceConfig =
  async (): Promise<CustomFoodSourceConfigResponse> => {
    return apiCall<CustomFoodSourceConfigResponse>(BASE_PATH, {
      method: 'GET',
    });
  };

export const saveCustomFoodSourceConfig = async (
  config: CustomFoodSourceConfig
): Promise<CustomFoodSourceConfigResponse> => {
  return apiCall<CustomFoodSourceConfigResponse>(BASE_PATH, {
    method: 'PUT',
    body: config,
  });
};

export const deleteCustomFoodSourceConfig =
  async (): Promise<CustomFoodSourceConfigResponse> => {
    return apiCall<CustomFoodSourceConfigResponse>(BASE_PATH, {
      method: 'DELETE',
    });
  };

export const testCustomFoodSource = async (
  payload: CustomFoodSourceTestRequest
): Promise<CustomFoodSourceTestResponse> => {
  return apiCall<CustomFoodSourceTestResponse>(`${BASE_PATH}/test`, {
    method: 'POST',
    body: payload,
  });
};
