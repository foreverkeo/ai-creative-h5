import type { DetailedHTMLProps, HTMLAttributes } from 'react';

export type TaskStatus =
  | 'queued'
  | 'preprocessing'
  | 'generating'
  | 'postprocessing'
  | 'succeeded'
  | 'failed';

export type Model3DQuality = 'fast' | 'pro';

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
  type: '3d' | 'music';
  status: TaskStatus;
  progress: number;
  stage_label: string;
  input: Record<string, unknown>;
  result: TResult | null;
  error: string | null;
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
