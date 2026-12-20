import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// On GitHub Pages a project site lives at /<repo>/, so the workflow sets VITE_BASE. Locally it is '/'.
export default defineConfig({ base: process.env.VITE_BASE ?? '/', plugins: [react()], server: { port: 5173 } });
