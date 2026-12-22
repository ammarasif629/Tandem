import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: { chunkSizeWarningLimit: 900 },
  // For "npm run dev": the page is served by Vite and the API by a running Tandem server.
  server: { port: 4518, proxy: { '/api': { target: 'http://127.0.0.1:4517', changeOrigin: true, configure: p => p.on('proxyReq', r => r.removeHeader('origin')) } } },
})
