import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Port 5174 (icctools uses 5173) so both apps can run side-by-side in dev
// and be served on distinct ports behind nginx on chardata in production.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
  },
  preview: {
    port: 5174,
    strictPort: true,
  },
})
