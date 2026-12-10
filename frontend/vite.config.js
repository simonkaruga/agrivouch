import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

// Pure compliance code shared with the backend, so the offline guardrail matches the server.
const shared = fileURLToPath(new URL('../shared', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@shared': shared } },
  server: {
    port: 3000,
    fs: { allow: ['..'] },
    proxy: {
      '/api': process.env.API_PROXY || 'http://localhost:4000'
    }
  }
})
