// Builds the web app into mobile/www for the native apps.
// Paths are relative (base ./) because the apps serve the files from their own origin, not /matilda/.
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' });

run('npx tsc -b');
run('npx vite build --base=./ --outDir mobile/www --emptyOutDir');
