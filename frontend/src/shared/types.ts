import type { DetailedHTMLProps, HTMLAttributes } from 'react';

export type TaskStatus =
  | 'queued'
  | 'preprocessing'
  | 'generating'
  | 'postprocessing'
  | 'succeeded'
  | 'failed';

export type Model3DQuality = 'fast' | 'pro';
export type AppType = '3d' | 'music';

export interface QuotaRules {
  music_instrumental_per_unit: number;
  music_vocal_per_unit: number;
  model3d_fast_per_unit: number;
  model3d_pro_per_unit: number;
  register_bonus_3d_units: number;
  register_bonus_music_units: number;
  allow_public_register: boolean;
  unit_costs: {
    music_instrumental: number;
    music_vocal: number;
    model3d_fast: number;
    model3d_pro: number;
  };
}

export interface UserProfile {
  id: string;
  username: string;
  nickname: string;
  phone: string;
  role: 'user' | 'admin';
  status: 'active' | 'disabled';
  external_platform_uid: string | null;
  model3d_units: number;
  music_units: number;
  remaining: {
    model3d_fast: number;
    model3d_pro: number;
    music_instrumental: number;
    music_vocal: number;
  };
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface AdminUserRecord extends UserProfile {
  task_count: number;
}

export interface QuotaLedgerItem {
  id: string;
  user_id: string;
  username?: string | null;
  nickname?: string | null;
  app_type: AppType;
  action: 'consume' | 'refund' | 'redeem' | 'admin_adjust' | 'platform_grant' | 'register_bonus';
  sub_type: string;
  delta_units: number;
  balance_after_units: number;
  task_id: string | null;
  ref_no: string | null;
  remark: string;
  created_at: string;
}

export interface RedeemCodeRecord {
  code: string;
  app_type: AppType;
  units: number;
  status: 'unused' | 'in_use' | 'used' | 'revoked';
  used_by: string | null;
  used_by_username?: string | null;
  used_at: string | null;
  batch_note: string;
  created_at: string;
  expires_at?: string | null;
  task_id?: string | null;
  access_url?: string;
}

export interface MusicPassInfo {
  code: string;
  status: 'unused' | 'in_use' | 'used' | 'revoked' | 'expired';
  expired: boolean;
  batch_note: string;
  created_at: string;
  expires_at: string | null;
  used_at: string | null;
  task_id: string | null;
  retention_days: number;
  task: TaskRecord<MusicResult> | null;
}

export interface AdminOverview {
  total_users: number;
  active_users: number;
  total_tasks: number;
  today_tasks: number;
  breakdown: {
    model3d_total: number;
    model3d_fast: number;
    model3d_pro: number;
    music_total: number;
    music_instrumental: number;
    music_vocal: number;
    failed_total: number;
  };
  net_consumed_units: {
    '3d': number;
    music: number;
  };
  storage_bytes: number;
}

export interface Model3DResult {
  glb_url: string;
  views_used: string[];
  title: string;
  quality?: Model3DQuality;
  file_size_bytes?: number;
  original_size_bytes?: number;
}

export interface MusicResult {
  title: string;
  preview_url: string;
  lossless_url: string;
  preview_format: 'mp3' | 'wav';
  style_tags: string;
  lyrics: string;
  instrumental: boolean;
}

export interface TaskRecord<TResult = Record<string, unknown>> {
  task_id: string;
  type: AppType;
  sub_type?: string;
  status: TaskStatus;
  progress: number;
  stage_label: string;
  input: Record<string, unknown>;
  result: TResult | null;
  error: string | null;
  user_id?: string | null;
  username?: string | null;
  cost_units?: number;
  refunded?: boolean;
  redeem_code?: string | null;
  assets_purged?: boolean;
  created_at: string;
  updated_at: string;
}

// 为 Google <model-viewer> Web Component 补充 TypeScript JSX 类型声明
declare global {
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': DetailedHTMLProps<
        HTMLAttributes<HTMLElement> & {
          src?: string;
          alt?: string;
          'auto-rotate'?: boolean;
          'camera-controls'?: boolean;
          'shadow-intensity'?: string;
          exposure?: string;
          'touch-action'?: string;
        },
        HTMLElement
      >;
    }
  }
}
