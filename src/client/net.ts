import type {
  FloorsResponse,
  TokenSpotlightResponse,
  WalletDetail,
  WalletProfile,
} from '../shared/domain.ts';

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      if (typeof record.error === 'string' && record.error.trim().length > 0) {
        return record.error;
      }
      if (typeof record.message === 'string' && record.message.trim().length > 0) {
        return record.message;
      }
    }
  } catch {
  }
  return response.statusText || `Request failed (${response.status})`;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return (await response.json()) as T;
}

export async function fetchFloors(): Promise<FloorsResponse> {
  return fetchJson<FloorsResponse>('/api/floors');
}

export async function fetchWalletProfile(wallet: string): Promise<WalletProfile> {
  const encoded = encodeURIComponent(wallet.trim());
  return fetchJson<WalletProfile>(`/api/wallet/${encoded}`);
}

export async function fetchWalletDetail(wallet: string): Promise<WalletDetail> {
  const encoded = encodeURIComponent(wallet.trim());
  return fetchJson<WalletDetail>(`/api/wallet/${encoded}/detail`);
}

export async function fetchTokenSpotlight(
  tokenAddress: string,
): Promise<TokenSpotlightResponse> {
  const encoded = encodeURIComponent(tokenAddress.trim());
  return fetchJson<TokenSpotlightResponse>(`/api/token/${encoded}/traders`);
}
