import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.js'

// Plain functions run in node. Components (*.test.jsx) run in happy-dom. Browser specs are in e2e/, for Playwright.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      projects: [
        { extends: true, test: { name: 'node', environment: 'node', include: ['src/**/*.test.js'] } },
        {
          extends: true,
          test: {
            name: 'dom',
            environment: 'happy-dom',
            include: ['src/**/*.test.jsx'],
            setupFiles: './vitest.setup.js',
          },
        },
      ],
    },
  }),
)
