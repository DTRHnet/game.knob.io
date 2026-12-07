import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  // Build variant (CG-A): VITE_PORTAL=crazygames produces the
  // CrazyGames portal build into dist-portal/ — the same tree, with
  // the portal adapter swapped in. The default (home) build aliases
  // ./portal-impl to the null adapter, so no CrazyGames code is
  // bundled into it at all.
  const portal = process.env.VITE_PORTAL === 'crazygames';
  return {
    plugins: [react(), tailwindcss()],
    build: {
      outDir: portal ? 'dist-portal' : 'dist',
    },
    resolve: {
      alias: [
        {find: '@', replacement: path.resolve(__dirname, '.')},
        ...(portal
          ? [
              {
                find: /^\.\/portal-impl$/,
                replacement: path.resolve(
                  __dirname,
                  'src/game/portal-impl-cg.ts'
                ),
              },
            ]
          : []),
      ],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
