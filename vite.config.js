import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const base = process.env.VITE_BASE || "/";

export default defineConfig({
  base,
  server: { allowedHosts: true },
  preview: { allowedHosts: true },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "icons/icon-192-lift-pad.png",
        "icons/icon-512-lift-pad.png",
        "icons/icon-maskable-512-lift-pad.png",
        "icons/apple-touch-icon-lift-pad.png"
      ],
      manifest: {
        id: base,
        scope: base,
        name: "GymBro",
        short_name: "GymBro",
        description: "行動優先重量訓練、體態與營養紀錄 App",
        theme_color: "#080B14",
        background_color: "#080B14",
        display: "standalone",
        orientation: "portrait",
        start_url: base,
        icons: [
          {
            src: `${base}icons/icon-192-lift-pad.png`,
            sizes: "192x192",
            type: "image/png",
            purpose: "any"
          },
          {
            src: `${base}icons/icon-512-lift-pad.png`,
            sizes: "512x512",
            type: "image/png",
            purpose: "any"
          },
          {
            src: `${base}icons/icon-maskable-512-lift-pad.png`,
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable"
          }
        ]
      },
      workbox: {
        importScripts: ["sw-notify.js"],
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"]
      }
    })
  ]
});
