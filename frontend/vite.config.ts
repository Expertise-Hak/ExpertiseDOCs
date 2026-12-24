import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/login': 'http://localhost:8000',
      '/register': 'http://localhost:8000',
      '/refresh': 'http://localhost:8000',
      '/me': 'http://localhost:8000',
      '/fields': 'http://localhost:8000',
      '/secretary': 'http://localhost:8000',
      '/forms': 'http://localhost:8000',
      '/files': 'http://localhost:8000',
    },
  },
});
