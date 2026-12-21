/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.PORT) || 5173,
    proxy: { '/api': process.env.FINFLOW_API_URL ?? 'http://localhost:8000' },
  },
  test: { environment: 'jsdom' },
})
