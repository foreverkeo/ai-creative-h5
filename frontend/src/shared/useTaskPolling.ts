import { useEffect, useRef, useState } from 'react';
import { apiFetch } from './api';
import type { TaskRecord } from './types';

interface UseTaskPollingOptions<T> {
  taskId: string | null;
  endpointPrefix?: string;
  queryString?: string;
  intervalMs?: number;
  onSuccess?: (task: TaskRecord<T>) => void;
  onFail?: (task: TaskRecord<T>) => void;
}

/**
 * 通用异步任务轮询 Hook：
 * 提交任务拿到 task_id 后，自动轮询任务状态，直到 succeeded 或 failed 自动停止。
 */
export function useTaskPolling<T>({
  taskId,
  endpointPrefix = '/api/v1/tasks',
  queryString = '',
  intervalMs = 2000,
  onSuccess,
  onFail,
}: UseTaskPollingOptions<T>) {
  const [task, setTask] = useState<TaskRecord<T> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onSuccessRef = useRef(onSuccess);
  const onFailRef = useRef(onFail);
  onSuccessRef.current = onSuccess;
  onFailRef.current = onFail;

  useEffect(() => {
    if (!taskId) {
      setTask(null);
      setError(null);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const res = await apiFetch(`${endpointPrefix}/${taskId}${queryString}`);
        if (!res.ok) throw new Error('查询任务状态失败');
        const data: TaskRecord<T> = await res.json();
        if (cancelled) return;

        setTask(data);
        setError(data.error);

        if (data.status === 'succeeded') {
          onSuccessRef.current?.(data);
          return;
        }
        if (data.status === 'failed') {
          onFailRef.current?.(data);
          return;
        }
        timer = window.setTimeout(poll, intervalMs);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '网络异常，请稍后重试');
      }
    };

    poll();

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [taskId, endpointPrefix, queryString, intervalMs]);

  const isPolling =
    Boolean(taskId) &&
    task?.status !== 'succeeded' &&
    task?.status !== 'failed' &&
    !error;

  return { task, error, isPolling };
}
