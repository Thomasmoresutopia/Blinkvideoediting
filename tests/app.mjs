// Lance la vraie application et renvoie de quoi la piloter. Usage : import { launch } from './app.mjs'
import { _electron } from 'playwright'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'
export async function launch(o = {}) {
  const home = o.home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cc-'))
  const app = await _electron.launch({ ...(process.env.CONTRECHAMP_EXE ? { executablePath: process.env.CONTRECHAMP_EXE } : {}), args: [...(process.env.CONTRECHAMP_EXE ? [] : [path.resolve(import.meta.dirname, '..')]), '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(o.args ?? [])], env: { ...process.env, CONTRECHAMP_HOME: home, CONTRECHAMP_EP: 'cpu', CONTRECHAMP_TOKEN_FILE: home + '/mcp.json', ...(o.env ?? {}) } })
  app.process().stderr.on('data', d => { const s = String(d); if (o.verbose || /Error|TypeError/.test(s) && !/dbus|gpu|viz|GetVSync/i.test(s)) process.stderr.write(s) })
  const w = await app.firstWindow(); const logs = []; w.on('console', m => { if (['error', 'warning'].includes(m.type())) { logs.push(m.text()); if (!o.quiet) console.log('  [page]', m.text().slice(0, 300)) } }); w.on('pageerror', e => { logs.push(e.message); console.log('  [erreur]', e.message, e.stack?.split('\n').slice(1, 4).join(' | ')) })
  await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.show(); b.unmaximize(); b.setContentSize(w, h) }, o.size ?? [1600, 980]); await w.waitForFunction(() => window.cc?.get().boot && window.cc.player); return { app, w, home, logs }
}
