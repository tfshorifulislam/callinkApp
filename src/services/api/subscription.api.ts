import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

/**
 * Paid Verified Creator Subscription (`/subscription`). ৳150 for 30 days,
 * paid wallet-only. Backend re-verifies status server-side on every read;
 * client state is display-only.
 */
export type SubscriptionPlan = 'verified_creator';

export type SubscriptionStatus = 'active' | 'expired';

export type SubscriptionPlanInfo = {
  plan: SubscriptionPlan;
  label: string;
  amount: number; // BDT
  amountPoisha: number;
  days: number;
  currency: 'BDT';
};

export type SubscriptionStatusResult = {
  plan: SubscriptionPlan | null;
  status: SubscriptionStatus;
  expiresAt: string | null;
  isActive: boolean;
  daysRemaining: number;
};

export type PurchaseSubscriptionResult = {
  status: SubscriptionStatus;
  expiresAt: string;
  balance: number;
  balancePoisha: number;
  transactionId: string;
  isRenewal: boolean;
};

export async function getSubscriptionPlan(): Promise<SubscriptionPlanInfo> {
  const response = await apiRequest<DataResponse<SubscriptionPlanInfo>>(
    '/subscription/plan',
    { method: 'GET' }
  );
  return response.data;
}

export async function getSubscriptionStatus(): Promise<SubscriptionStatusResult> {
  const response = await apiRequest<DataResponse<SubscriptionStatusResult>>(
    '/subscription/me',
    { method: 'GET' }
  );
  return response.data;
}

export async function purchaseSubscription(): Promise<PurchaseSubscriptionResult> {
  const response = await apiRequest<DataResponse<PurchaseSubscriptionResult>>(
    '/subscription/purchase',
    { method: 'POST', body: {} }
  );
  return response.data;
}
