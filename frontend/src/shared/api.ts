const TOKEN_KEY = 'ai_creative_token';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // 忽略无痕模式存储异常
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // 忽略无痕模式存储异常
  }
}

export function consumeSsoTokenFromUrl(): string | null {
  try {
    const url = new URL(window.location.href);
    const ssoToken = url.searchParams.get('sso_token');
    if (ssoToken && ssoToken.trim()) {
      setAuthToken(ssoToken.trim());
      url.searchParams.delete('sso_token');
      window.history.replaceState({}, '', url.toString());
      return ssoToken.trim();
    }
  } catch {
    // 忽略 URL 解析错误
  }
  return null;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers });
}

export function formatUnits(val: number | undefined | null): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0.00';
  return num.toFixed(2).replace(/\.00$/, '');
}

export function formatUnitCost(perUnit: number | undefined | null): string {
  const n = Number(perUnit ?? 0);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const cost = 1 / n;
  return Number(cost.toFixed(3)).toString();
}
