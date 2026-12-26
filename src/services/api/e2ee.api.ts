import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export type DeviceSummaryDto = {
  id: string;
  userId: string;
  deviceId: number;
  deviceName: string;
  registrationId: number;
  identityKey: string;
  signedPreKeyId: number;
  availablePreKeys: number;
  isPrimary?: boolean;
  isRevoked: boolean;
  revokedAt: string | null;
  createdAt: string;
  lastSeenAt: string;
};

export type DevicePreKeyBundleDto = {
  userId: string;
  deviceId: number;
  isPrimary?: boolean;
  registrationId: number;
  identityKey: string;
  signedPreKey: {
    keyId: number;
    publicKey: string;
    signature: string;
  };
  oneTimePreKey: {
    keyId: number;
    publicKey: string;
  } | null;
};

export async function registerE2eeDevice(input: {
  deviceId: number;
  deviceName?: string;
  registrationId: number;
  identityKey: string;
  signedPreKey: { keyId: number; publicKey: string; signature: string };
  oneTimePreKeys: { keyId: number; publicKey: string }[];
}): Promise<DeviceSummaryDto> {
  const res = await apiRequest<DataResponse<DeviceSummaryDto>>(
    '/e2ee/devices/register',
    { method: 'POST', body: input }
  );
  return res.data;
}

export async function listE2eeDevices(): Promise<DeviceSummaryDto[]> {
  const res = await apiRequest<DataResponse<DeviceSummaryDto[]>>(
    '/e2ee/devices',
    { method: 'GET' }
  );
  return res.data;
}

export async function replenishE2eePreKeys(
  deviceId: number,
  input: {
    signedPreKey?: { keyId: number; publicKey: string; signature: string };
    oneTimePreKeys: { keyId: number; publicKey: string }[];
  }
): Promise<{ availablePreKeys: number }> {
  const res = await apiRequest<DataResponse<{ availablePreKeys: number }>>(
    `/e2ee/devices/${deviceId}/prekeys`,
    { method: 'POST', body: input }
  );
  return res.data;
}

export async function revokeE2eeDevice(
  deviceId: number
): Promise<{ deviceId: number; revokedAt: string }> {
  const res = await apiRequest<
    DataResponse<{ deviceId: number; revokedAt: string }>
  >(`/e2ee/devices/${deviceId}`, { method: 'DELETE' });
  return res.data;
}

export async function setPrimaryE2eeDevice(
  deviceId: number,
  confirmTransfer = true
): Promise<DeviceSummaryDto> {
  const res = await apiRequest<DataResponse<DeviceSummaryDto>>(
    `/e2ee/devices/${deviceId}/primary`,
    { method: 'POST', body: { confirmTransfer } }
  );
  return res.data;
}

export async function getUserPreKeyBundles(
  userId: string,
  deviceId?: number,
  consume = true
): Promise<DevicePreKeyBundleDto[]> {
  const res = await apiRequest<DataResponse<DevicePreKeyBundleDto[]>>(
    `/e2ee/users/${encodeURIComponent(userId)}/bundle`,
    {
      method: 'GET',
      query: {
        ...(deviceId ? { deviceId } : {}),
        ...(consume ? {} : { consume: 'false' }),
      },
    }
  );
  return res.data;
}
