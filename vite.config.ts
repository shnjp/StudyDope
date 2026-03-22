import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  lint: { options: { typeAware: true, typeCheck: true } },
  test: {
    projects: [
      {
        test: {
          name: "unit",
          globals: true,
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.ai.test.ts"],
        },
      },
      {
        test: {
          name: "ai",
          globals: true,
          environment: "node",
          include: ["src/**/*.ai.test.ts"],
          testTimeout: 60_000,
        },
      },
    ],
  },
});
