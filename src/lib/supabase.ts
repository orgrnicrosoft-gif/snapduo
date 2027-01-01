import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export const BACKEND_MODE = (import.meta.env.VITE_BACKEND_MODE as string | undefined)?.trim().toLowerCase() || '';
export const isSqliteMode = BACKEND_MODE === 'sqlite';

export const STORAGE_PROVIDER = (import.meta.env.VITE_STORAGE_PROVIDER as string | undefined)?.trim().toLowerCase() || 'supabase';

export const INVITE_CODE = (import.meta.env.VITE_INVITE_CODE as string | undefined)?.trim() || '';

export const isCloudConfigured = Boolean(
  !isSqliteMode &&
  url &&
  anonKey &&
  !url.includes('YOUR_PROJECT') &&
  !anonKey.includes('YOUR_ANON_KEY')
);

export const isExternalStorageEnabled =
  isCloudConfigured && (STORAGE_PROVIDER === 'b2' || STORAGE_PROVIDER === 'r2' || STORAGE_PROVIDER === 's3');

export const supabase: SupabaseClient | null = isCloudConfigured
  ? createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

export function usernameToEmail(username: string): string {
  const clean = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return `${clean}@duosnap.local`;
}
