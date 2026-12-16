import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Build-time boundary guard ensuring top-level `server/` and `api/` code
 * can NEVER be accidentally bundled into the read-only Human Observatory `dist/`.
 */
function forbidServerImportsPlugin() {
  return {
    name: 'synthpolis-forbid-server-imports',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer) return null;
      const normalized = source.replace(/\\/g, '/');
      if (
        normalized.startsWith('/server/') ||
        normalized.includes('../server/') ||
        normalized.includes('/api/') ||
        normalized.includes('../api/') ||
        normalized === '@google/genai' ||
        normalized === '@vercel/functions'
      ) {
        throw new Error(
          `[SynthPolis Security Boundary] Forbidden server-only import "${source}" detected in frontend file "${importer}".`
        );
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [forbidServerImportsPlugin(), tailwindcss(), react()],
  envPrefix: 'VITE_',
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router'],
          query: ['@tanstack/react-query'],
          motion: ['motion'],
          supabase: ['@supabase/supabase-js'],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
