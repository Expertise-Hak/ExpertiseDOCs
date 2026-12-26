import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const { VITE_API_PROXY_TARGET = 'http://127.0.0.1:8000' } = loadEnv(mode, process.cwd(), 'VITE_API_PROXY_TARGET');
  const proxy = Object.fromEntries(
    ['/login', '/logout', '/register', '/refresh', '/me', '/fields', '/secretary', '/expert', '/admin', '/forms', '/files']
      .map(path => [path, VITE_API_PROXY_TARGET]),
  );

  return {
    plugins: [react()],
    server: { port: 5173, proxy },
    preview: { proxy },
  };
});
