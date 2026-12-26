import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { ridesAPI } from './rides-api.ts';

export default defineConfig({
  base: './',
  plugins: [ridesAPI(fileURLToPath(new URL('rides', import.meta.url)))],
  server: { host: '127.0.0.1', port: 5180, strictPort: true, watch: { ignored: ['**/rides/**'] } },
});
