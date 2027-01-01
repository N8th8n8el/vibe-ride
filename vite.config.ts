import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { plansAPI } from './plans-api.ts';
import { ridesAPI } from './rides-api.ts';
import { zwiftAPI } from './zwift.ts';

export default defineConfig({
  base: './',
  plugins: [ridesAPI(fileURLToPath(new URL('rides', import.meta.url))), plansAPI(fileURLToPath(new URL('plans', import.meta.url))), zwiftAPI()],
  server: { host: '127.0.0.1', port: 5180, strictPort: true, watch: { ignored: ['**/rides/**', '**/plans/**'] } },
});
