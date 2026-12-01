import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'
import prefresh from '@prefresh/vite'
import mdx from '@mdx-js/rollup'

import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { generateManifest } from './scripts/render_manifest.mjs'
import { THUMB_SUFFIX, ensureThumb } from './scripts/generate_render_thumbs.mjs'
import highlightCode from './scripts/highlight_code.mjs'
import content, { contentAssets } from './scripts/content.mjs'
import { manualDirectory, manualRemarkPlugins } from './scripts/manual-search.mjs'

const root = path.dirname(fileURLToPath(import.meta.url))

// The pushed commit of the sibling MeshEditor repo.
const meshEditorRevision = execFileSync('git', ['-C', path.resolve(root, '../MeshEditor'), 'rev-parse', 'origin/main'], {
  encoding: 'utf8',
}).trim()

// In production, /MeshEditor/render-data/ is real files on the server, published by
// scripts/deploy_render_data.sh. In development and preview, serve the
// same URLs straight from the sibling MeshEditor repo's render output tree, generating
// thumbnails on demand into the same cache the deploy script uses.
const serveRenderData = (server: ViteDevServer | PreviewServer) => {
  const sourceDir = path.resolve(root, '../MeshEditor/render')
  const thumbCacheDir = path.resolve(root, 'node_modules/.cache/render-thumbs')
  const contentTypes = { '.webp': 'image/webp', '.mp4': 'video/mp4' }

  const serve = (req, res, filePath, contentType) => {
    const { size } = statSync(filePath)
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/)
    if (range) {
      const start = range[1] ? Number(range[1]) : 0
      const end = range[2] ? Number(range[2]) : size - 1
      res.writeHead(206, {
        'Content-Type': contentType,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
      })
      createReadStream(filePath, { start, end }).pipe(res)
    } else {
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': size, 'Accept-Ranges': 'bytes' })
      createReadStream(filePath).pipe(res)
    }
  }

  server.middlewares.use('/MeshEditor/render-data', (req, res) => {
    const urlPath = decodeURIComponent((req.url ?? '').split('?')[0])
    if (urlPath === '/manifest.json') {
      if (!existsSync(sourceDir)) {
        res.statusCode = 404
        res.end(`Render source dir not found: ${sourceDir}`)
        return
      }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(generateManifest(sourceDir)))
      return
    }

    if (urlPath.endsWith(THUMB_SUFFIX)) {
      const sourcePath = path.join(sourceDir, urlPath.slice(0, -THUMB_SUFFIX.length))
      if (!sourcePath.startsWith(sourceDir + path.sep) || !existsSync(sourcePath)) return res.writeHead(404).end()
      const thumbPath = path.join(thumbCacheDir, urlPath)
      ensureThumb(sourcePath, thumbPath)
      return serve(req, res, thumbPath, 'image/jpeg')
    }

    const filePath = path.join(sourceDir, urlPath)
    const contentType = contentTypes[path.extname(filePath)]
    if (!contentType || !filePath.startsWith(sourceDir + path.sep) || !existsSync(filePath)) return res.writeHead(404).end()
    serve(req, res, filePath, contentType)
  })
}

const githubActivityDevServer = () => {
  const activityFile = path.join(root, 'node_modules/.cache/github-activity.json')
  return {
    name: 'github-activity-data',
    configureServer(server) {
      server.middlewares.use('/github-activity/activity.json', (_req, res) => {
        if (!existsSync(activityFile)) {
          res.statusCode = 404
          res.end('Run scripts/update_github_activity.py to create local activity data')
          return
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        createReadStream(activityFile).pipe(res)
      })
    },
  }
}

const manualFiles = `**/${manualDirectory}/**/*.mdx`
const mdxOptions = { jsxImportSource: 'preact', rehypePlugins: [highlightCode] }

export default defineConfig({
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: 'preact',
    },
  },
  build: {
    outDir: 'build',
  },
  define: {
    __MESH_EDITOR_REVISION__: JSON.stringify(meshEditorRevision),
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    content(),
    mdx({ ...mdxOptions, include: manualFiles, remarkPlugins: [...manualRemarkPlugins, contentAssets] }),
    mdx({ ...mdxOptions, exclude: manualFiles, remarkPlugins: [contentAssets] }),
    prefresh(),
    {
      name: 'mesh-editor-render-data',
      configureServer: serveRenderData,
      configurePreviewServer: serveRenderData,
    },
    githubActivityDevServer(),
  ],
  base: '/',
})
