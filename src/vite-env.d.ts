/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** "true" on Deploy Previews: the app runs only the synthetic demo, never production data. */
  readonly VITE_DFP_DEMO_ONLY?: string;
}
interface ImportMeta { readonly env: ImportMetaEnv }
