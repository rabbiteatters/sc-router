/**
 * Pull the Reputation & Career faction icons out of the local Star Citizen
 * install and cache them as PNGs. The in-game icons are 256px or larger,
 * which stays sharp next to a crop from a screenshot.
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const CACHE_DIR = join(homedir(), 'AppData', 'Local', 'sc-router', 'rep-icons')
const MANIFEST = join(CACHE_DIR, 'manifest.json')
const ICON_SIZE = 256

/** Game texture for each reputation name, keyed by lowercase letters and digits. */
const ICON_FILES = {
  adagioholdings: ['rep_ui_icon_logo_adagioholdings.dds'],
  arccorp: ['rep_ui_icon_logo_arccorp.dds'],
  bitzeros: [],
  bountyhuntersguild: ['rep_ui_icon_logo_bountyhunterguild.dds'],
  citizensforprosperity: ['Branding_CitizensForPyro_Icon_1x1.dds'],
  covalex: ['rep_ui_icon_logo_covalex.dds'],
  covalexindependentcontractors: ['rep_ui_icon_logo_covalex.dds'],
  crusaderindustries: ['rep_ui_icon_logo_crusaderindustries.dds'],
  eckhartsecurity: ['rep_ui_icon_logo_eckhart_diff.dds', 'rep_ui_icon_logo_eckhart_a_diff.dds'],
  foxwellenforcement: ['rep_ui_icon_logo_foxwellenforcement.dds'],
  ftlcourier: ['rep_ui_icon_logo_ftl.dds'],
  headhunters: ['Branding_Headhunters_Icon_1x1.dds'],
  hockrowagency: ['rep_ui_icon_logo_hockrow.dds'],
  hurstondynamics: ['rep_ui_icon_logo_hurstondynamics.dds'],
  intersecdefensesolutions: ['rep_ui_icon_logo_intersec.dds'],
  lingfamilyhauling: ['rep_ui_icon_logo_lingfamily.dds'],
  mercenaryguild: ['rep_ui_icon_logo_mercenaryguild.dds'],
  microtech: ['rep_ui_icon_logo_microtech.dds'],
  northrockservicegroup: ['rep_ui_icon_logo_northrock.dds'],
  rayariincorporated: ['rep_ui_icon_logo_rayari_diff.dds'],
  reccobattaglia: ['rep_ui_icon_NPC_ReccoBattaglia-v3.dds', 'rep_ui_icon_NPC_reccobattaglia.dds'],
  redwindlinehaul: ['rep_ui_icon_logo_redwind.dds'],
  shubininterstellar: ['rep_ui_icon_logo_shubininterstellar.dds'],
  tarpits: ['rep_ui_icon_logo_tarpits.dds'],
  interstellartransportguild: ['rep_ui_icon_logo_transportguild.dds'],
  unifieddistributionmanagement: ['rep_ui_icon_logo_udm.dds'],
  unitedwayfarersclub: ['rep_ui_icon_logo_uwc_diff.dds'],
  vaughn: ['rep_ui_icon_logo_vaughn.dds'],
  wikeloemporium: ['rep_ui_icon_logo_wikelo_diff.dds'],
  wildstarracing: ['rep_ui_icon_logo_wildstarracing.dds'],
  ruto: ['rep_ui_icon_NPC_ruto.dds'],
  wallaceklim: ['rep_ui_icon_NPC_wallaceklim.dds'],
  teciapacheco: ['rep_ui_icon_NPC_teciapacheco.dds'],
  teciattwitchpacheco: ['rep_ui_icon_NPC_teciapacheco.dds'],
  clovusdarneely: ['rep_ui_icon_NPC_clovusdarneely.dds'],
}

export function factionIconKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

export function repIconCacheDir() {
  return CACHE_DIR
}

function crcTable() {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
}

const CRC_TABLE = crcTable()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const name = Buffer.from(type)
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  name.copy(out, 4)
  data.copy(out, 8)
  out.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length)
  return out
}

function encodePng(width, height, rgba) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function rgb565(value) {
  const r = (value >> 11) & 31
  const g = (value >> 5) & 63
  const b = value & 31
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)]
}

function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ]
}

function decodeDxt(payload, width, height, dxt5) {
  const rgba = Buffer.alloc(width * height * 4)
  const blocksX = Math.ceil(width / 4)
  const blocksY = Math.ceil(height / 4)
  const blockSize = dxt5 ? 16 : 8
  let offset = 0
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++) {
      let alphaAt = () => 255
      let colorOffset = offset
      if (dxt5) {
        const a0 = payload[offset]
        const a1 = payload[offset + 1]
        let bits = 0n
        for (let i = 0; i < 6; i++) bits |= BigInt(payload[offset + 2 + i]) << BigInt(8 * i)
        const alphas = [a0, a1]
        if (a0 > a1) {
          for (let i = 1; i <= 6; i++) alphas.push(Math.round(((7 - i) * a0 + i * a1) / 7))
        } else {
          for (let i = 1; i <= 4; i++) alphas.push(Math.round(((5 - i) * a0 + i * a1) / 5))
          alphas.push(0, 255)
        }
        alphaAt = (index) => alphas[Number((bits >> BigInt(index * 3)) & 7n)]
        colorOffset = offset + 8
      }
      const c0 = payload.readUInt16LE(colorOffset)
      const c1 = payload.readUInt16LE(colorOffset + 2)
      const cbits = payload.readUInt32LE(colorOffset + 4)
      const colors = [rgb565(c0), rgb565(c1)]
      if (dxt5 || c0 > c1) {
        colors.push(mix(colors[0], colors[1], 1 / 3), mix(colors[0], colors[1], 2 / 3))
      } else {
        colors.push(mix(colors[0], colors[1], 1 / 2), [0, 0, 0])
      }
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px
          const y = by * 4 + py
          if (x >= width || y >= height) continue
          const index = py * 4 + px
          const colorIndex = (cbits >> (index * 2)) & 3
          const color = colors[colorIndex]
          const alpha = !dxt5 && c0 <= c1 && colorIndex === 3 ? 0 : alphaAt(index)
          const dest = (y * width + x) * 4
          rgba[dest] = color[0]
          rgba[dest + 1] = color[1]
          rgba[dest + 2] = color[2]
          rgba[dest + 3] = alpha
        }
      }
      offset += blockSize
    }
  }
  return rgba
}

function topMipPayload(ddsPath, width, height, dxt5) {
  let split = ''
  for (let n = 1; n < 12; n++) {
    const candidate = `${ddsPath}.${n}`
    if (!existsSync(candidate)) break
    split = candidate
  }
  const block = dxt5 ? 16 : 8
  const need = Math.ceil(width / 4) * Math.ceil(height / 4) * block
  if (split) {
    const payload = readFileSync(split)
    if (payload.length >= need) return payload.subarray(0, need)
  }
  const file = readFileSync(ddsPath)
  if (file.length >= 128 + need) return file.subarray(128, 128 + need)
  return null
}

function downscale(rgba, width, height, size) {
  if (width === size && height === size) return rgba
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    const y0 = Math.floor((y * height) / size)
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / size))
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor((x * width) / size)
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / size))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let count = 0
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * width + sx) * 4
          r += rgba[i]
          g += rgba[i + 1]
          b += rgba[i + 2]
          a += rgba[i + 3]
          count++
        }
      }
      const dest = (y * size + x) * 4
      out[dest] = Math.round(r / count)
      out[dest + 1] = Math.round(g / count)
      out[dest + 2] = Math.round(b / count)
      out[dest + 3] = Math.round(a / count)
    }
  }
  return out
}

function ddsToPng(ddsPath) {
  const header = readFileSync(ddsPath)
  if (header.length < 128 || header.toString('ascii', 0, 4) !== 'DDS ') return null
  const height = header.readUInt32LE(12)
  const width = header.readUInt32LE(16)
  const fourcc = header.toString('ascii', 84, 88)
  const dxt5 = fourcc === 'DXT5'
  if (!dxt5 && fourcc !== 'DXT1') return null
  const payload = topMipPayload(ddsPath, width, height, dxt5)
  if (!payload) return null
  const rgba = decodeDxt(payload, width, height, dxt5)
  const fitted = downscale(rgba, width, height, ICON_SIZE)
  return encodePng(ICON_SIZE, ICON_SIZE, fitted)
}

function firstExisting(paths) {
  return paths.find((path) => path && existsSync(path)) ?? ''
}

function findP4k() {
  const roots = [
    process.env.STAR_CITIZEN_DIR,
    'D:\\Roberts Space Industries\\StarCitizen',
    'C:\\Program Files\\Roberts Space Industries\\StarCitizen',
    'E:\\Roberts Space Industries\\StarCitizen',
    join(homedir(), 'Roberts Space Industries', 'StarCitizen'),
  ].filter(Boolean)
  for (const root of roots) {
    for (const channel of ['LIVE', 'PTU', 'EPTU', 'HOTFIX']) {
      const p4k = join(root, channel, 'Data.p4k')
      if (existsSync(p4k)) return p4k
    }
  }
  return ''
}

function findUnp4k() {
  return firstExisting([
    process.env.UNP4K,
    join(homedir(), 'AppData', 'Local', 'sc-router', 'tools', 'unp4k.exe'),
    join(tmpdir(), 'unp4k', 'unp4k.exe'),
  ])
}

function indexExtracted(dir, found = new Map()) {
  if (!existsSync(dir)) return found
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = statSync(path)
    if (stat.isDirectory()) indexExtracted(path, found)
    else if (/\.dds$/i.test(name)) found.set(name.toLowerCase(), path)
  }
  return found
}

function cacheIsFresh(p4k) {
  if (!existsSync(MANIFEST) || !p4k) return false
  try {
    const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
    return manifest.p4k === p4k && manifest.mtime === statSync(p4k).mtimeMs && manifest.count > 0
  } catch {
    return false
  }
}

let pending = null

/** Build the icon cache from Data.p4k when the game install and unp4k are available. */
export function ensureRepIcons() {
  if (pending) return pending
  pending = Promise.resolve().then(() => {
    const p4k = findP4k()
    if (cacheIsFresh(p4k)) return CACHE_DIR
    const unp4k = findUnp4k()
    if (!p4k || !unp4k) return existsSync(CACHE_DIR) ? CACHE_DIR : ''
    const extractDir = join(tmpdir(), 'sc-router-rep-icons')
    mkdirSync(extractDir, { recursive: true })
    for (const filter of ['rep_ui_icon', 'Branding_Headhunters_Icon_1x1', 'Branding_CitizensForPyro_Icon_1x1']) {
      const ran = spawnSync(unp4k, [p4k, filter], { cwd: extractDir, encoding: 'utf8' })
      if (ran.status !== 0) return existsSync(CACHE_DIR) ? CACHE_DIR : ''
    }
    const files = indexExtracted(extractDir)
    mkdirSync(CACHE_DIR, { recursive: true })
    let count = 0
    for (const [key, names] of Object.entries(ICON_FILES)) {
      const source = names.map((name) => files.get(name.toLowerCase())).find(Boolean)
      if (!source) continue
      const png = ddsToPng(source)
      if (!png) continue
      writeFileSync(join(CACHE_DIR, `${key}.png`), png)
      count++
    }
    writeFileSync(
      MANIFEST,
      JSON.stringify({ p4k, mtime: statSync(p4k).mtimeMs, count, builtAt: Date.now() }),
    )
    return CACHE_DIR
  }).finally(() => {
    pending = null
  })
  return pending
}

export function cachedRepIcon(name) {
  const key = factionIconKey(name)
  if (!key) return ''
  const file = join(CACHE_DIR, `${key}.png`)
  return existsSync(file) ? file : ''
}
