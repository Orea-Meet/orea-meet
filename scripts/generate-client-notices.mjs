import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const nodeModules = path.join(root, 'node_modules');

function readPackageFile(packageName, fileName) {
  const filePath = path.join(nodeModules, ...packageName.split('/'), fileName);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing canonical notice file: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8').trimEnd();
}

const sections = [
  ['React', 'react', 'LICENSE'],
  ['React DOM', 'react-dom', 'LICENSE'],
  ['React Router', 'react-router', 'LICENSE.md'],
  ['Lucide React', 'lucide-react', 'LICENSE'],
  ['Motion', 'motion', 'LICENSE.md'],
  ['Tailwind CSS', 'tailwindcss', 'LICENSE'],
  ['Workbox runtime', 'workbox-core', 'LICENSE'],
  ['JetBrains Mono', '@fontsource-variable/jetbrains-mono', 'LICENSE'],
  ['Plus Jakarta Sans', '@fontsource-variable/plus-jakarta-sans', 'LICENSE']
];

const output = [
  'Orea Meet - Client Third-Party Notices',
  '',
  'The following notices apply to third-party components redistributed in the Orea Meet production client build.',
  ''
];

for (const [heading, packageName, fileName] of sections) {
  output.push(`===== ${heading} (${packageName}) =====`, '', readPackageFile(packageName, fileName), '');
}

output.push(
  '===== Workbox runtime components =====',
  '',
  'The generated client service worker contains Workbox core, routing, precaching, strategies, and navigation routing code, and the client bundle includes the Workbox window runtime.',
  '',
  'Applicable Workbox packages: workbox-core, workbox-routing, workbox-precaching, workbox-strategies, and workbox-window.',
  '',
  'Their canonical package license text is reproduced above under "Workbox runtime (workbox-core)" and applies to the redistributed Workbox runtime components.',
  ''
);

const outputPath = path.join(root, 'CLIENT_THIRD_PARTY_NOTICES.txt');
fs.writeFileSync(outputPath, `${output.join('\n').trimEnd()}\n`);
console.log(`Wrote ${outputPath}`);
