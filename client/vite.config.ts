import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('lucide-react')) return 'vendor-icons';
            return 'vendor';
          }
          if (id.includes('/src/pages/CandidatesPage')) return 'page-candidates';
          if (id.includes('/src/pages/SettingsPage')) return 'page-settings';
          if (id.includes('/src/pages/DemandsPage')) return 'page-demands';
          if (id.includes('/src/pages/MatchingPage')) return 'page-matching';
          if (id.includes('/src/pages/PipelinePage')) return 'page-pipeline';
          if (id.includes('/src/pages/DashboardPage')) return 'page-dashboard';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3888',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:3888',
        changeOrigin: true,
      },
    },
  },
});
