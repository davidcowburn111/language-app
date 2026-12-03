/**
 * Account + data server (Supabase). These are public client values: the URL and the publishable key
 * are meant to ship inside the app; row-level security decides who can see and change what.
 * Override at build time with VITE_SUPABASE_URL / VITE_SUPABASE_KEY.
 */
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL || 'https://unjpjrbbjfnqnquzfvyy.supabase.co';
export const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_KEY || 'sb_publishable_SLPK8jA0QCljQk2OTdziPA_gqlAsNMk';

/** Public website, used for invite links and email links (the Android app has no web address of its own). */
export const SITE_URL: string = import.meta.env.VITE_SITE_URL || 'https://davidcowburn111.github.io/language-app/';

export const APP_NAME = 'Language App';
export const GITHUB_REPO = 'davidcowburn111/language-app';
