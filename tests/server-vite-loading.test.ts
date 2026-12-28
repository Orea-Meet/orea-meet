import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('server Vite loading', () => {
  const root = process.cwd();
  const serverSource = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');

  it('does not eagerly import Vite at module load', () => {
    expect(serverSource).not.toMatch(/^\s*import\s+.*\bfrom\s+['"]vite['"]/m);
    expect(serverSource).toMatch(/await\s+import\(['"]vite['"]\)/);
  });

  it('loads Vite only inside the development server branch', () => {
    const devBranch = serverSource.indexOf("process.env.NODE_ENV !== 'production'");
    const viteDynamicImport = serverSource.indexOf("await import('vite')");
    const productionBranch = serverSource.indexOf("} else if (process.env.NODE_ENV === 'production')");

    expect(devBranch).toBeGreaterThanOrEqual(0);
    expect(viteDynamicImport).toBeGreaterThan(devBranch);
    expect(viteDynamicImport).toBeLessThan(productionBranch);
  });

  it('sets production mode before importing the production server bundle', () => {
    const startScript = fs.readFileSync(path.join(root, 'scripts', 'start-production.mjs'), 'utf8');
    const modeAssignment = startScript.indexOf("process.env.NODE_ENV = 'production'");
    const serverImport = startScript.indexOf("await import('../dist/server.cjs')");

    expect(modeAssignment).toBeGreaterThanOrEqual(0);
    expect(serverImport).toBeGreaterThan(modeAssignment);
  });

  it('exits on startup failure instead of leaving a live process without a listener', () => {
    expect(serverSource).toMatch(/startServer\(\)\.catch\(\(err\) => \{/);
    expect(serverSource).toMatch(/Startup failed; refusing to serve without a ready database/);
    expect(serverSource).toMatch(/process\.exit\(1\)/);
  });
});
