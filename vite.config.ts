import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

const onVercel = !!process.env.VERCEL;

export default defineConfig(({ command }) => ({
  plugins: [
    tailwindcss(),
    tsconfigPaths({ projects: ["./tsconfig.json"] }),
    tanstackStart({
      importProtection: {
        behavior: "error",
        client: {
          files: ["**/server/**"],
          specifiers: ["server-only"],
        },
      },
      server: { entry: "server" },
    }),
    ...(command === "build"
      ? [
          nitro(
            onVercel
              ? { preset: "vercel" }
              : {
                  preset: "node-server",
                  output: {
                    dir: "dist",
                    serverDir: "dist/server",
                    publicDir: "dist/client",
                  },
                },
          ),
        ]
      : []),
    react(),
  ],
}));
