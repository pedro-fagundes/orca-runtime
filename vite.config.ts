import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
export default defineConfig({
  base: './',
  plugins: [react(), tailwind()],
  build: {
    assetsInlineLimit: 200000,
    cssCodeSplit: false,
    modulePreload: false,
    license: { fileName: 'THIRD_PARTY.md' },
    chunkSizeWarningLimit: 650,
  },
})
