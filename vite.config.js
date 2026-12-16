import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.png", "logo.png"],
      manifest: {
        name: "GMakers Manager",
        short_name: "GMakers",
        description: "Wedding ring manufacturing order management",
        theme_color: "#18221c",
        background_color: "#f8f7f2",
        display: "standalone",
        start_url: "/",
        icons: [
          {
            src: "/icon.png",
            sizes: "any",
            type: "image/png",
            purpose: "any",
          },
        ],
      },
      workbox: { globPatterns: ["**/*.{js,css,html,svg,png,ico}"]},
    }),
  ],
});
