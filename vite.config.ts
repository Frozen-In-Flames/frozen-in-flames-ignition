import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import react from '@vitejs/plugin-react';

// Frozen In Flames: Ignition — Svelte shell, React islands, one build.
export default defineConfig({
  base: './',
  plugins: [svelte(), react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
