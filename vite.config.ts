import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/uroflow_collect_pwa/',
  plugins: [react()],
});
