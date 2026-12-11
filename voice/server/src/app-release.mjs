// The phone app's updates: build-apk.sh writes out/app.json next to the APK; the app asks GET /app/latest and,
// if newer, downloads GET /app/apk (both need the token) and checks the sha256 before installing.
import { readFileSync, statSync, createReadStream } from 'node:fs'
import { join, basename } from 'node:path'

export function readRelease(dir) {
  try {
    const r = JSON.parse(readFileSync(join(dir, 'app.json'), 'utf8'))
    if (!Number.isInteger(r.versionCode) || !r.file || !/^[0-9a-f]{64}$/.test(r.sha256 || '')) return null
    const file = join(dir, basename(r.file))
    return { versionCode: r.versionCode, versionName: String(r.versionName || ''), sha256: r.sha256, size: statSync(file).size, file }
  } catch { return null }
}

export function releaseRoutes(dir) {
  return {
    latest(res) {
      const r = readRelease(dir)
      res.writeHead(r ? 200 : 404, { 'content-type': 'application/json' })
      res.end(JSON.stringify(r ? { versionCode: r.versionCode, versionName: r.versionName, sha256: r.sha256, size: r.size } : { error: 'no release' }))
    },
    apk(res) {
      const r = readRelease(dir)
      if (!r) { res.writeHead(404); return res.end() }
      res.writeHead(200, { 'content-type': 'application/vnd.android.package-archive', 'content-length': r.size })
      createReadStream(r.file).pipe(res)
    },
  }
}
