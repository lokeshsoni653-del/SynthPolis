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
        normalized === '@vercel/functions' ||
        normalized === '@resvg/resvg-js'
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
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/react-router/')) {
            return 'react';
          }
          if (id.includes('@tanstack/react-query')) return 'query';
          if (id.includes('/motion/') || id.includes('framer-motion')) return 'motion';
          if (id.includes('@supabase/')) return 'supabase';
          if (id.includes('@radix-ui/') || id.includes('/cmdk/')) return 'radix';
          if (id.includes('lucide-react')) return 'icons';
          if (id.includes('@capacitor/')) return 'capacitor';
          if (id.includes('@fontsource')) return 'fonts';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
});
