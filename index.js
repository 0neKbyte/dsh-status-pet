// dsh-status-pet — Host 入口（只做装配）
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Runtime } from './lib/runtime.js?rev=15'

export const name = 'dsh-status-pet'

const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url))

export function apply(ctx) {
  const pkg = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'))
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const runtime = new Runtime(ctx, { packageRoot: PACKAGE_ROOT, dshHome, version: pkg.version })
  ctx.effect(() => {
    try { runtime.start() } catch (err) { console.warn('[status-pet] start failed: ' + String(err?.message || err)) }
    return () => runtime.stop()
  })
}
