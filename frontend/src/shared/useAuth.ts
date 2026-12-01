import { useCallback, useEffect, useState } from 'react';
import {
  apiFetch,
  clearAuthToken,
  consumeSsoTokenFromUrl,
  getAuthToken,
  setAuthToken,
} from './api';
import type { AppType, QuotaRules, UserProfile } from './types';

export function useAuth() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [quotaRules, setQuotaRules] = useState<QuotaRules | null>(null);
  const [allowRegister, setAllowRegister] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/auth/public-config');
      if (!res.ok) return;
      const data = await res.json();
      setQuotaRules(data.quota_rules || null);
      setAllowRegister(Boolean(data.allow_public_register));
    } catch {
      // 忽略网络波动
    }
  }, []);

  const refreshMe = useCallback(async () => {
    const token = getAuthToken();
    if (!token) {
      setUser(null);
      return null;
    }
    try {
      const res = await apiFetch('/api/v1/auth/me');
      if (res.status === 401 || res.status === 403) {
        clearAuthToken();
        setUser(null);
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json();
      setUser(data.user || null);
      if (data.quota_rules) setQuotaRules(data.quota_rules);
      return data.user as UserProfile;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      consumeSsoTokenFromUrl();
      await Promise.all([refreshPublicConfig(), refreshMe()]);
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshPublicConfig, refreshMe]);

  const login = async (username: string, password: string) => {
    const res = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || '登录失败');
    }
    setAuthToken(data.token);
    setUser(data.user);
    if (data.quota_rules) setQuotaRules(data.quota_rules);
    return data.user as UserProfile;
  };

  const register = async (payload: {
    username: string;
    password: string;
    nickname?: string;
    phone?: string;
  }) => {
    const res = await fetch('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || '注册失败');
    }
    setAuthToken(data.token);
    setUser(data.user);
    if (data.quota_rules) setQuotaRules(data.quota_rules);
    return data.user as UserProfile;
  };

  const logout = () => {
    clearAuthToken();
    setUser(null);
  };

  const redeemCode = async (
    code: string,
    expectedAppType?: AppType
  ): Promise<{ app_type: AppType; units: number }> => {
    const res = await apiFetch('/api/v1/auth/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        ...(expectedAppType ? { expected_app_type: expectedAppType } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || '兑换失败');
    }
    if (data.user) setUser(data.user);
    if (data.quota_rules) setQuotaRules(data.quota_rules);
    return { app_type: data.app_type, units: data.units };
  };

  return {
    user,
    quotaRules,
    allowRegister,
    loading,
    refreshMe,
    refreshPublicConfig,
    login,
    register,
    logout,
    redeemCode,
  };
}
