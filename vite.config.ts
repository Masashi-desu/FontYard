import { defineConfig } from 'vite';
import { localProjectApi } from './server/local-api.ts';

export default defineConfig({
  base: './',
  plugins: [localProjectApi()],
  server: { host: '127.0.0.1', port: 5174, fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/fontyard.json', '**/*.fontyard-tmp'] } },
  preview: { host: '127.0.0.1', port: 4174 },
});
