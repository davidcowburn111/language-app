/** Picks the backend: the real server, or the in-browser one for end-to-end tests (VITE_BACKEND=memory). */
import type { Api } from './types';
import { MemoryApi } from './memory';
import { SupabaseApi } from './supabase';

export const api: Api = import.meta.env.VITE_BACKEND === 'memory' ? new MemoryApi() : new SupabaseApi();
