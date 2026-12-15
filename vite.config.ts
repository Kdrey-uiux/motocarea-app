import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// STAGING BRANCH ONLY, never merge to main: on Vercel, stop the build unless it uses the
// staging database. This also keeps the live site from ever being built from this branch.
const LIVE_PROJECT = 'cqkwlyqajtajkvctgdeu'
if (process.env.VERCEL) {
  const url = process.env.VITE_SUPABASE_URL || ''
  if (!url || !process.env.VITE_SUPABASE_ANON_KEY) {
    throw new Error('Staging: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY for Preview in Vercel.')
  }
  if (url.includes(LIVE_PROJECT)) {
    throw new Error('Staging: VITE_SUPABASE_URL points to the LIVE database. Use the motocare-staging project.')
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Libraries in their own files: they rarely change, so phones keep them cached
        // between app updates (and no single file goes over the 500 kB warning)
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler|react-router|react-router-dom)[\\/]/ },
            { name: 'vendor-supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'vendor-motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/ },
          ],
        },
      },
    },
  },
})
