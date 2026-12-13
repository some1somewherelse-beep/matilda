// Builds the web app from the repository root into desktop/web, which the desktop app serves.
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const out = fileURLToPath(new URL('../web', import.meta.url))
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' })

run('npx tsc -b')
run(`npx vite build --base=/ --outDir "${out}" --emptyOutDir`)
