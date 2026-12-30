import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

/**
 * Monetization eligibility + application (`/monetization`). The
 * backend re-verifies every criterion server-side on submission;
 * client state is display-only progress.
 */
export type MonetizationCriterion = {
  key: 'followers' | 'account_age' | 'verified';
  label: string;
  current: number;
  required: number;
  met: boolean;
};

export type MonetizationEligibility = {
  followers: number;
  requiredFollowers: number;
  accountAgeDays: number;
  requiredAccountAgeDays: number;
  isVerified: boolean;
  eligible: boolean;
  criteria: MonetizationCriterion[];
};

export type MonetizationRequestStatus = 'pending' | 'approved' | 'rejected';

export type MonetizationRequest = {
  id: string;
  userId: string;
  status: MonetizationRequestStatus;
  criteriaSnapshot: MonetizationEligibility;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export async function getMonetizationEligibility(): Promise<MonetizationEligibility> {
  const response = await apiRequest<DataResponse<MonetizationEligibility>>(
    '/monetization/eligibility',
    { method: 'GET' }
  );
  return response.data;
}

export async function submitMonetizationRequest(): Promise<MonetizationRequest> {
  const response = await apiRequest<DataResponse<MonetizationRequest>>(
    '/monetization/requests',
    { method: 'POST', body: {} }
  );
  return response.data;
}

export async function getMyMonetizationRequest(): Promise<MonetizationRequest | null> {
  const response = await apiRequest<DataResponse<MonetizationRequest | null>>(
    '/monetization/requests/me',
    { method: 'GET' }
  );
  return response.data ?? null;
}
