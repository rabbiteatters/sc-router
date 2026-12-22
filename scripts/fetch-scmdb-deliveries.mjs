/**
 * Download latest SCMDB merged dump and write the bundled delivery-demo catalog.
 * Usage: node scripts/fetch-scmdb-deliveries.mjs   (Node 22.18+ / 23.6+ for .ts imports)
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDeliveryCatalog } from '../src/lib/scmdbDeliveries.ts'

const SCMDB = 'https://scmdb.net'
const OUT = join(dirname(fileURLToPath(import.meta.url)), '../src/data/scmdbDeliveries.json')

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`${url} → ${res.status}`)
  return res.json()
}

const versions = await fetchJson(`${SCMDB}/data/versions.json`)
const latest = versions?.[0]
if (!latest?.file) throw new Error('No SCMDB version listed')
console.log('Fetching', latest.version, latest.file)
const data = await fetchJson(`${SCMDB}/data/${latest.file}`)
const catalog = buildDeliveryCatalog(data, latest.version)
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(catalog))
console.log(`Wrote ${catalog.count} deliveries, ${catalog.givers.length} givers → ${OUT}`)
