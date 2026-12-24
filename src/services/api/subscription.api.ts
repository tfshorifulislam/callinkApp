import { apiRequest } from './client';
import type {
  DepositPaymentMethod,
  DepositPaymentMethodInfo,
} from './wallet.api';

type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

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
  /** `users.verified_until` from the backend (badge expiry). */
  verifiedUntil: string | null;
  isActive: boolean;
  daysRemaining: number;
};

export type PurchaseSubscriptionResult = {
  status: SubscriptionStatus;
  expiresAt: string;
  verifiedUntil: string;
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

/**
 * Monthly Verified Profile payments via bKash/Nagad
 * (`/subscription/verification-payments`). Submitting a request never
 * activates verification by itself: the backend activates it only after
 * the payment is confirmed (pending → approved), extending
 * `verified_until` by 30 days. The price is fixed server-side at ৳150.
 */
export type VerificationPaymentStatus = 'pending' | 'approved' | 'rejected';

export type VerificationPaymentRequest = {
  id: string;
  /** Amount in BDT (always the fixed ৳150 price). */
  amount: number;
  amountPoisha: number;
  paymentMethod: DepositPaymentMethod;
  transactionId: string;
  status: VerificationPaymentStatus;
  rejectionReason: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type { DepositPaymentMethodInfo };

export async function getVerificationPaymentMethods(): Promise<
  DepositPaymentMethodInfo[]
> {
  const response = await apiRequest<DataResponse<DepositPaymentMethodInfo[]>>(
    '/subscription/verification-payments/methods',
    { method: 'GET' }
  );
  return Array.isArray(response.data) ? response.data : [];
}

export async function createVerificationPaymentRequest(input: {
  paymentMethod: DepositPaymentMethod;
  transactionId: string;
}): Promise<VerificationPaymentRequest> {
  const response = await apiRequest<DataResponse<VerificationPaymentRequest>>(
    '/subscription/verification-payments/requests',
    { method: 'POST', body: input }
  );
  return response.data;
}

export async function getVerificationPaymentRequests(params?: {
  page?: number;
  limit?: number;
}): Promise<{
  items: VerificationPaymentRequest[];
  pagination: PaginationMeta;
}> {
  const query = new URLSearchParams();
  if (params?.page) query.set('page', String(params.page));
  if (params?.limit) query.set('limit', String(params.limit));
  const suffix = query.toString() ? `?${query.toString()}` : '';
  const response = await apiRequest<
    DataResponse<{
      items: VerificationPaymentRequest[];
      pagination: PaginationMeta;
    }>
  >(`/subscription/verification-payments/requests${suffix}`, { method: 'GET' });
  return response.data;
}

export async function getVerificationPaymentRequestById(
  id: string
): Promise<VerificationPaymentRequest> {
  const response = await apiRequest<DataResponse<VerificationPaymentRequest>>(
    `/subscription/verification-payments/requests/${id}`,
    { method: 'GET' }
  );
  return response.data;
}
