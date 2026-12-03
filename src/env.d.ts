/// <reference types="vite/client" />
declare const __APP_VERSION__: string;
declare const __BUILD_NUMBER__: string;
declare const __WEB_BUILD__: number;

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_KEY?: string;
  readonly VITE_SITE_URL?: string;
  /** "memory" = in-browser fake server, for end-to-end tests and trying the app without an account. */
  readonly VITE_BACKEND?: string;
}
