import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"

// In place, the template reads the design system from this repo, CSS and JS. In an app,
// delete `alias`: the installed @codecaine-ai/design-system resolves these.
const repo = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url))

export default defineConfig({
  // EFFECT_UI_DEVTOOLS_SERVER reaches the app as import.meta.env (see src/main.ts).
  envPrefix: ["VITE_", "EFFECT_UI_"],
  resolve: {
    alias: {
      "@codecaine-ai/design-system/fonts.css": repo("css/fonts.css"),
      "@codecaine-ai/design-system/tokens.css": repo("dist/css/tokens.css"),
      "@codecaine-ai/design-system/layout.css": repo("css/layout.css"),
      "@codecaine-ai/design-system/place": repo("dist/js/place.js")
    }
  },
  server: { fs: { allow: [repo("")] } },
  build: { target: "es2022" }
})
