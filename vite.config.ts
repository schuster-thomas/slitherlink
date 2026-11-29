import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite';

/** Writes dist/sw.js with a precache list of every built file (offline support). */
function serviceWorker(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'slitherlink-service-worker',
    apply: 'build',
    configResolved(c) {
      config = c;
    },
    closeBundle() {
      const outDir = join(config.root, config.build.outDir);
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else if (entry.name !== 'sw.js') files.push(relative(outDir, path).split('\\').join('/'));
        }
      };
      walk(outDir);
      files.sort();
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join(outDir, f)));
      const urls = ['./', ...files.filter((f) => f !== 'index.html')];
      const sw = readFileSync(join(config.root, 'src/sw.js'), 'utf8')
        .replace('__PRECACHE__', JSON.stringify(urls))
        .replace('__VERSION__', hash.digest('hex').slice(0, 12));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

export default defineConfig({
  base: '/slitherlink/',
  worker: { format: 'es' },
  plugins: [serviceWorker()],
});
