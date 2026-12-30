import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

/**
 * Owner dashboard insights (`/dashboard`). Without `from`/`to` the
 * backend returns one rolling month ending now.
 */
export type DashboardInsights = {
  views: number;
  newFollowers: number;
  periodStart: string;
  periodEnd: string;
  verified: boolean;
};

export async function getDashboardInsights(params?: {
  from?: string;
  to?: string;
}): Promise<DashboardInsights> {
  const response = await apiRequest<DataResponse<DashboardInsights>>(
    '/dashboard/insights',
    {
      method: 'GET',
      query: {
        from: params?.from,
        to: params?.to,
      },
    }
  );
  return response.data;
}
