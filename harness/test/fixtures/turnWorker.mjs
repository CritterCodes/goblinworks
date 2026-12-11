// A stress worker: takes the turn again and again; while it holds it, puts down a file holding its pid (made whole by a
// link, so it is never there empty). Finding it there with a live owner is an overlap (two holders at once), written
// down; a killed owner's is cleared.
import { linkSync, rmSync, appendFileSync, writeFileSync, readFileSync } from 'node:fs'
import { takeTurn } from '../../src/heavyTurn.mjs'
const [file, inside, overlaps] = process.argv.slice(2)
const alive = pid => { try { process.kill(pid, 0); return !/^\S+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) } catch { return false } }
const tmp = `${inside}.${process.pid}`
writeFileSync(tmp, String(process.pid))
for (;;) {
  const give = await takeTurn('stress', { file, env: {}, everyMs: 1, waitMs: 60_000, say: () => {} })
  if (!give) continue
  let placed = false
  while (!placed) {
    try { linkSync(tmp, inside); placed = true } catch {
      let owner = null; try { owner = Number(readFileSync(inside, 'utf8')) } catch { continue }
      if (alive(owner)) { appendFileSync(overlaps, `${process.pid} found ${owner}\n`); break }
      rmSync(inside, { force: true })
    }
  }
  if (!placed) { give(); continue }
  await new Promise(r => setTimeout(r, 2))
  rmSync(inside, { force: true })
  give()
}
