import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite dev server runs on http://localhost:5173 by default, which is
// the origin the API allows via CORS_ORIGIN in server/.env.example.
export default defineConfig({
  plugins: [react()],
});
