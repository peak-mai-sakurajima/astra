import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'module'
import path from 'path'

const require = createRequire(import.meta.url)
let reactWindowPath: string | undefined
try {
  reactWindowPath = path.resolve(path.dirname(require.resolve('react-window-v2')), 'react-window.js').replace(/\\/g, '/')
} catch {
  // Fall back to default resolution if react-window-v2 alias is not present
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, 'src/preload/index.ts'),
          sidraPreload: path.resolve(__dirname, 'src/preload/sidraPreload.ts')
        }
      }
    }
  },
  renderer: {
    plugins: [
      react(),
      reactWindowPath ? {
        name: 'alias-react-window',
        enforce: 'pre' as const,
        resolveId(id: string) {
          if (id === 'react-window') {
            return reactWindowPath
          }
          return null
        }
      } : null
    ].filter(Boolean),
    resolve: {
      alias: reactWindowPath
        ? [{ find: /^react-window$/, replacement: reactWindowPath }]
        : []
    },
    server: {
      fs: {
        allow: [
          path.resolve('.').replace(/\\/g, '/'),
          path.resolve('..').replace(/\\/g, '/'),
          path.resolve('../..').replace(/\\/g, '/'),
          path.resolve('../../feishin-1.17.0').replace(/\\/g, '/')
        ]
      }
    }
  }
})
