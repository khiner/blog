// Builds the /MeshEditor/render gallery manifest from a MeshEditor render tree, where
// each leaf dir holds media named `<Scene>[.<MaterialVariant>].(webp|mp4)`, optionally
// nested one level deeper for format variants (e.g. Lantern/glTF-Draco/Lantern.webp).
// Emits { rows: [{ dir, items: [{ name, src, v, width?, height? }] }] }, with dimensions
// and content hashes from an optional dims.json (see generate_render_thumbs.mjs).
// `v` is a content hash the page appends to media URLs, so a republished render shows up before the
// browser's week-long cache expires. Hashing content, not mtime, keeps URLs stable across fresh checkouts.

import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentHash } from './generate_render_thumbs.mjs'

const MEDIA_EXTENSIONS = new Set(['.webp', '.mp4'])

export const generateManifest = (rootDir, dims = {}) => {
  const itemsByRowDir = new Map()

  const addMediaFile = (relPath, filePath) => {
    const segments = relPath.split('/')
    const fileName = segments.pop()
    const stem = fileName.slice(0, fileName.lastIndexOf('.'))
    const [scene, ...materialParts] = stem.split('.')
    const material = materialParts.join('.')

    const leafDir = segments[segments.length - 1]
    const isFormatVariant = segments.length >= 2 && leafDir !== scene && segments[segments.length - 2] === scene
    // A scene's own folder is not a row, as in USD stages rendered to `<Stage>/<Stage>/<Stage>.mp4`.
    const rowSegments = segments.slice(0, isFormatVariant ? -2 : -1)
    while (rowSegments.at(-1) === scene) rowSegments.pop()
    const rowDir = rowSegments.join('/')
    const nameParts = isFormatVariant ? [scene, leafDir] : [scene]
    if (material) nameParts.push(material)

    if (!itemsByRowDir.has(rowDir)) itemsByRowDir.set(rowDir, [])
    const { width, height, hash } = dims[relPath] ?? {}
    itemsByRowDir
      .get(rowDir)
      .push({ name: nameParts.join(' · '), src: relPath, v: hash ?? contentHash(filePath), width, height })
  }

  const walk = (dir, relDir) => {
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      const relPath = relDir ? `${relDir}/${dirent.name}` : dirent.name
      const filePath = path.join(dir, dirent.name)
      if (dirent.isDirectory()) walk(filePath, relPath)
      else if (MEDIA_EXTENSIONS.has(path.extname(dirent.name))) addMediaFile(relPath, filePath)
    }
  }
  walk(rootDir, '')

  const rows = [...itemsByRowDir.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dir, items]) => ({ dir, items: items.sort((a, b) => a.name.localeCompare(b.name)) }))
  return { rows }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [rootDir, dimsPath] = process.argv.slice(2)
  if (!rootDir) {
    console.error('Usage: node render_manifest.mjs <render-dir> [dims.json]')
    process.exit(1)
  }
  const dims = dimsPath ? JSON.parse(readFileSync(dimsPath, 'utf8')) : {}
  console.log(JSON.stringify(generateManifest(rootDir, dims), null, 2))
}
