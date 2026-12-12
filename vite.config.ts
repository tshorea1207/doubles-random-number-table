import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { existsSync, readdirSync, createReadStream } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * マッチングテストのログ配信（dev サーバー専用）
 *   GET <base>__matchtest/list                    → ログディレクトリ名の配列（新しい順）
 *   GET <base>__matchtest/files/<dir>/report.json → report.json
 */
function matchtestLogs(): Plugin {
  const root = resolve('matchtest-logs')
  return {
    name: 'matchtest-logs',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? ''
        const i = url.indexOf('/__matchtest/')
        if (i < 0) return next()
        const rest = decodeURIComponent(url.slice(i + '/__matchtest/'.length).split('?')[0])

        if (rest === 'list') {
          const dirs = existsSync(root)
            ? readdirSync(root, { withFileTypes: true })
                .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'report.json')))
                .map((d) => d.name)
                .sort()
                .reverse()
            : []
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(dirs))
          return
        }

        const m = rest.match(/^files\/([^/\\]+)\/report\.json$/)
        if (!m || m[1].includes('..') || !existsSync(join(root, m[1], 'report.json'))) {
          res.statusCode = 404
          res.end('not found')
          return
        }
        res.setHeader('Content-Type', 'application/json')
        createReadStream(join(root, m[1], 'report.json')).pipe(res)
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: '/doubles-random-number-table/',
  plugins: [react(), matchtestLogs()],
})
