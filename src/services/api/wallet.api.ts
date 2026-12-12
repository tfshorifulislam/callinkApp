import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

/**
 * Wallet (`/wallet`). Amounts are BDT numbers; the backend stores
 * integer poisha and manages the balance transactionally.
 */
export type WalletSummary = {
  balancePoisha: number;
  balance: number;
  currency: 'BDT';
};

export type WalletTransactionKind = 'credit' | 'debit';
export type WalletTransactionCategory =
  | 'withdrawal'
  | 'refund'
  | 'admin_credit';
export type WalletTransactionStatus =
  | 'pending'
  | 'completed'
  | 'rejected'
  | 'failed';
export type WithdrawalMethod = 'bkash' | 'nagad' | 'bank';

export type WalletTransaction = {
  id: string;
  kind: WalletTransactionKind;
  category: WalletTransactionCategory;
  title: string;
  amount: number;
  amountPoisha: number;
  balanceAfter: number;
  status: WalletTransactionStatus;
  method: WithdrawalMethod | null;
  accountMasked: string | null;
  note: string | null;
  createdAt: string;
};

export type WithdrawalRequest = {
  id: string;
  method: WithdrawalMethod;
  amount: number;
  amountPoisha: number;
  status: 'pending' | 'approved' | 'rejected';
  accountMasked: string;
  reviewedAt: string | null;
  createdAt: string;
};

export async function getWallet(): Promise<WalletSummary> {
  const response = await apiRequest<DataResponse<WalletSummary>>(
    '/wallet/me',
    { method: 'GET' }
  );
  return response.data;
}

export async function getWalletTransactions(params?: {
  page?: number;
  limit?: number;
}): Promise<{ items: WalletTransaction[]; pagination: PaginationMeta }> {
  const response = await apiRequest<
    DataResponse<{ items: WalletTransaction[]; pagination: PaginationMeta }>
  >('/wallet/transactions', {
    method: 'GET',
    query: {
      page: params?.page ?? 1,
      limit: params?.limit ?? 20,
    },
  });
  return {
    items: Array.isArray(response.data?.items) ? response.data.items : [],
    pagination: response.data.pagination,
  };
}

export async function submitWithdrawal(input: {
  method: WithdrawalMethod;
  amount: number;
  accountNumber: string;
}): Promise<{
  withdrawal: WithdrawalRequest;
  balance: number;
  balancePoisha: number;
}> {
  const response = await apiRequest<
    DataResponse<{
      withdrawal: WithdrawalRequest;
      balance: number;
      balancePoisha: number;
    }>
  >('/wallet/withdrawals', { method: 'POST', body: input });
  return response.data;
}
