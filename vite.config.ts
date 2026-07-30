import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.NODE_ENV === 'production' ? "/sf500/" : "/";

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      base,
      scope: base,
      includeAssets: ['organic.gif', 'robots.txt', 'vite.svg'],
      manifest: {
        name: 'REDtone IOT',
        short_name: 'REDtone IOT',
        description: 'REDtone IOT - Real-time monitoring',
        theme_color: '#88B04B',
        background_color: '#F5F0E1',
        display: 'standalone',
        orientation: 'portrait',
        scope: base,
        start_url: base,
        id: base,
        icons: [
          {
            src: `${base}organic.gif`,
            sizes: '192x192',
            type: 'image/gif',
            purpose: 'any'
          },
          {
            src: `${base}organic.gif`,
            sizes: '512x512',
            type: 'image/gif',
            purpose: 'any'
          },
          {
            src: `${base}organic.gif`,
            sizes: '512x512',
            type: 'image/gif',
            purpose: 'maskable'
          }
        ],
        categories: ['agriculture', 'monitoring', 'iot'],
        shortcuts: [
          {
            name: 'Dashboard',
            short_name: 'Dashboard',
            description: 'View farm dashboard',
            url: base,
            icons: [{ src: `${base}organic.gif`, sizes: '192x192', type: 'image/gif' }]
          }
        ]
      },
      workbox: {
        // Exclude HTML files from precaching - they should always be fetched fresh
        globPatterns: ['**/*.{js,css,ico,png,svg,gif,woff,woff2}'],
        globIgnores: ['**/*.html'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024, // 3 MB limit
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              }
            }
          },
          {
            // Use NetworkFirst for HTML files to always get fresh versions
            urlPattern: /\.html$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'html-cache',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 0 // Don't cache HTML
              },
              networkTimeoutSeconds: 3
            }
          }
        ],
        navigateFallback: `${base}index.html`,
        navigateFallbackDenylist: [/^\/api/],
        // Enable notification handling
        skipWaiting: true,
        clientsClaim: true
      },
      devOptions: {
        enabled: false
      }
    })
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
        },
      },
    },
  },
});