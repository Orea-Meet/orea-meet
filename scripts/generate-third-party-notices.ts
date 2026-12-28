#!/usr/bin/env bun
import fs from 'node:fs';
import path from 'node:path';

interface PackageInventoryEntry {
  name: string;
  version: string;
  license: string;
  status: string;
  noticeFiles: string[];
  lockPaths: Set<string>;
}

const ROOT = process.cwd();
const NODE_MODULES = path.join(ROOT, 'node_modules');
const BUN_LOCK_PATH = path.join(ROOT, 'bun.lock');
const PKG_JSON_PATH = path.join(ROOT, 'package.json');
const OUT_FILE = path.join(ROOT, 'THIRD_PARTY_INVENTORY.md');

const NOTICE_FILE_PATTERN =
  /^(license|licence|notice|copying|unlicense)([-_.].*)?(\.[^.]+)?$/i;

// Standard SPDX License List identifiers (3.x core + common variants/exceptions)
const SPDX_IDS = new Set<string>([
  '0BSD', 'AAL', 'Abstyles', 'AdaCore-doc', 'Adobe-2006', 'Adobe-Display-PostScript',
  'Adobe-Glyph', 'Adobe-Utopia', 'ADSL', 'AFL-1.1', 'AFL-1.2', 'AFL-2.0', 'AFL-2.1',
  'AFL-3.0', 'Afmparse', 'AGPL-1.0', 'AGPL-1.0-only', 'AGPL-1.0-or-later',
  'AGPL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'Aladdin', 'AMD-newlib',
  'AMDPLPA', 'AML', 'AML-glslang', 'AMPAS', 'ANTLR-PD', 'ANTLR-PD-fallback',
  'any-OSI', 'Apache-1.0', 'Apache-1.1', 'Apache-2.0', 'APAFML', 'APL-1.0',
  'App-s2p', 'APSL-1.0', 'APSL-1.1', 'APSL-1.2', 'APSL-2.0', 'Arphic-1999',
  'Artistic-1.0', 'Artistic-1.0-cl8', 'Artistic-1.0-Perl', 'Artistic-2.0',
  'ASWF-Digital-Assets-1.0', 'ASWF-Digital-Assets-1.1', 'Baekmuk', 'Bahyph',
  'Barr', 'Beerware', 'Bitstream-Charter', 'Bitstream-Vera', 'BitTorrent-1.0',
  'BitTorrent-1.1', 'blessing', 'BlueOak-1.0.0', 'Boehm-GC', 'Borceux',
  'Brian-Gladman-2-Clause', 'Brian-Gladman-3-Clause', 'BSD-1-Clause', 'BSD-2-Clause',
  'BSD-2-Clause-Patent', 'BSD-2-Clause-Views', 'BSD-3-Clause', 'BSD-3-Clause-Attribution',
  'BSD-3-Clause-Clear', 'BSD-3-Clause-LBNL', 'BSD-3-Clause-Modification',
  'BSD-3-Clause-No-Military-License', 'BSD-3-Clause-No-Nuclear-License',
  'BSD-3-Clause-No-Nuclear-License-2014', 'BSD-3-Clause-No-Nuclear-Warranty',
  'BSD-3-Clause-Open-MPI', 'BSD-4-Clause', 'BSD-4-Clause-Shortened',
  'BSD-4-Clause-UC', 'BSD-4.3RENO', 'BSD-4.3TAHOE', 'BSD-Advertising-Acknowledgement',
  'BSD-Attribution-HPND-disclaimer', 'BSD-Inferno-Nettverk', 'BSD-Protection',
  'BSD-Source-Code', 'BSD-Systemics', 'BSD-Systemics-W3Works', 'BSL-1.0', 'BUSL-1.1',
  'bzip2-1.0.6', 'C-UDA-1.0', 'CAL-1.0', 'CAL-1.0-Combined-Work-Exception',
  'Caldera', 'Caldera-no-preamble', 'CATOSL-1.1', 'CC-BY-1.0', 'CC-BY-2.0',
  'CC-BY-2.5', 'CC-BY-3.0', 'CC-BY-3.0-AT', 'CC-BY-3.0-DE', 'CC-BY-3.0-IGO',
  'CC-BY-3.0-NL', 'CC-BY-3.0-US', 'CC-BY-4.0', 'CC-BY-NC-1.0', 'CC-BY-NC-2.0',
  'CC-BY-NC-2.5', 'CC-BY-NC-3.0', 'CC-BY-NC-4.0', 'CC-BY-NC-ND-1.0', 'CC-BY-NC-ND-2.0',
  'CC-BY-NC-ND-2.5', 'CC-BY-NC-ND-3.0', 'CC-BY-NC-ND-4.0', 'CC-BY-NC-SA-1.0',
  'CC-BY-NC-SA-2.0', 'CC-BY-NC-SA-2.5', 'CC-BY-NC-SA-3.0', 'CC-BY-NC-SA-4.0',
  'CC-BY-ND-1.0', 'CC-BY-ND-2.0', 'CC-BY-ND-2.5', 'CC-BY-ND-3.0', 'CC-BY-ND-4.0',
  'CC-BY-SA-1.0', 'CC-BY-SA-2.0', 'CC-BY-SA-2.0-UK', 'CC-BY-SA-2.1-JP',
  'CC-BY-SA-2.5', 'CC-BY-SA-3.0', 'CC-BY-SA-3.0-AT', 'CC-BY-SA-3.0-DE',
  'CC-BY-SA-3.0-IGO', 'CC-BY-SA-4.0', 'CC-PDDC', 'CC0-1.0', 'CDDL-1.0',
  'CDDL-1.1', 'CDL-1.0', 'CDLA-Permissive-1.0', 'CDLA-Permissive-2.0',
  'CDLA-Sharing-1.0', 'CECILL-1.0', 'CECILL-1.1', 'CECILL-2.0', 'CECILL-2.1',
  'CECILL-B', 'CECILL-C', 'CERN-OHL-1.1', 'CERN-OHL-1.2', 'CERN-OHL-P-2.0',
  'CERN-OHL-S-2.0', 'CERN-OHL-W-2.0', 'CFITSIO', 'ClArtistic', 'CNRI-Jython',
  'CNRI-Python', 'CNRI-Python-GPL-Compatible', 'COIL-1.0', 'Community-Spec-1.0',
  'Condor-1.1', 'copyleft-next-0.3.0', 'copyleft-next-0.3.1', 'CPAL-1.0',
  'CPL-1.0', 'CPOL-1.02', 'Cronyx', 'Crossword', 'CrystalStacker', 'CUA-OPL-1.0',
  'Cube', 'curl', 'D-FSL-1.0', 'dl-de-by-2-0', 'DOC', 'Dotseqn', 'DRL-1.0',
  'DSDP', 'dvipdfm', 'ECL-1.0', 'ECL-2.0', 'EFL-1.0', 'EFL-2.0', 'eGenix',
  'Elastic-2.0', 'Entessa', 'EPICS', 'EPL-1.0', 'EPL-2.0', 'ErlPL-1.1',
  'etalab-2.0', 'EUDatagrid', 'EUPL-1.0', 'EUPL-1.1', 'EUPL-1.2', 'Eurosym',
  'Fair', 'FDK-AAC', 'Frameworx-1.0', 'FreeBSD-DOC', 'FreeImage', 'FSFAP',
  'FSFAP-no-warranty-disclaimer', 'FSFUL', 'FSFULLR', 'FSFULLRWD', 'FTL',
  'GD', 'GFDL-1.1-invariants-only', 'GFDL-1.1-invariants-or-later',
  'GFDL-1.1-no-invariants-only', 'GFDL-1.1-no-invariants-or-later', 'GFDL-1.1-only',
  'GFDL-1.1-or-later', 'GFDL-1.2-invariants-only', 'GFDL-1.2-invariants-or-later',
  'GFDL-1.2-no-invariants-only', 'GFDL-1.2-no-invariants-or-later', 'GFDL-1.2-only',
  'GFDL-1.2-or-later', 'GFDL-1.3-invariants-only', 'GFDL-1.3-invariants-or-later',
  'GFDL-1.3-no-invariants-only', 'GFDL-1.3-no-invariants-or-later', 'GFDL-1.3-only',
  'GFDL-1.3-or-later', 'Giftware', 'GL2PS', 'Glide', 'Glulxe', 'GLWTPL',
  'gnuplot', 'GPL-1.0-only', 'GPL-1.0-or-later', 'GPL-2.0', 'GPL-2.0-only',
  'GPL-2.0-or-later', 'GPL-3.0', 'GPL-3.0-only', 'GPL-3.0-or-later', 'gSOAP-1.3b',
  'HaskellReport', 'Hippocratic-2.1', 'HP-1986', 'HPND', 'HPND-sell-variant',
  'HTMLTIDY', 'IBM-pibs', 'ICU', 'IEC-Code-Components-EULA', 'IJG', 'IJG-short',
  'ImageMagick', 'iMatix', 'Imlib2', 'Info-ZIP', 'Inner-Net-2.0', 'Intel',
  'Intel-ACPI', 'Interbase-1.0', 'IPA', 'IPL-1.0', 'ISC', 'Jam', 'JasPer-2.0',
  'JPL-image', 'JSON', 'Kastrup', 'Kazlib', 'Knuth-CTAN', 'LAL-1.2', 'LAL-1.3',
  'Latex2e', 'Latex2e-translated-notice', 'Leptonica', 'LGPL-2.0', 'LGPL-2.0-only',
  'LGPL-2.0-or-later', 'LGPL-2.1', 'LGPL-2.1-only', 'LGPL-2.1-or-later',
  'LGPL-3.0', 'LGPL-3.0-only', 'LGPL-3.0-or-later', 'LGPLLR', 'Libpng',
  'libpng-2.0', 'libselinux-1.0', 'libtiff', 'libutil-David-Nugent', 'LiLiQ-P-1.1',
  'LiLiQ-R-1.1', 'LiLiQ-Rplus-1.1', 'Linux-man-pages-copyleft',
  'Linux-man-pages-copyleft-2-para', 'Linux-man-pages-copyleft-var', 'Linux-OpenIB',
  'LOOP', 'LPD-document', 'LPL-1.0', 'LPL-1.02', 'LPPL-1.0', 'LPPL-1.1',
  'LPPL-1.2', 'LPPL-1.3a', 'LPPL-1.3c', 'LZMA-SDK-9.11-to-9.20', 'LZMA-SDK-9.22',
  'MakeIndex', 'Martin-Birgmeier', 'McPhee-slideshow', 'metamail', 'Minpack',
  'MirOS', 'MIT', 'MIT-0', 'MIT-advertising', 'MIT-CMU', 'MIT-enna', 'MIT-feh',
  'MIT-Festival', 'MIT-Modern-Variant', 'MIT-open-group', 'MIT-Wu', 'MITNFA',
  'Motosoto', 'MPEG-SSG', 'mpi-permissive', 'mpich2', 'MPL-1.0', 'MPL-1.1',
  'MPL-2.0', 'MPL-2.0-no-copyleft-exception', 'mplus', 'MS-LPL', 'MS-PL', 'MS-RL',
  'MTLL', 'MulanPSL-1.0', 'MulanPSL-2.0', 'Multics', 'Mup', 'Naumen', 'NBPL-1.0',
  'NCGL-UK-2.0', 'NCSA', 'Net-SNMP', 'NetCDF', 'Newsletr', 'NGPL', 'NICTA-1.0',
  'NIST-PD', 'NIST-PD-fallback', 'NIST-Software', 'NLOD-1.0', 'NLOD-2.0', 'NLPL',
  'Nokia', 'NOSL', 'Noweb', 'NPL-1.0', 'NPL-1.1', 'NPOSL-3.0', 'NRL', 'NTP',
  'NTP-0', 'O-UDA-1.0', 'OCCT-PL', 'OCLC-2.0', 'ODbL-1.0', 'ODC-By-1.0',
  'OFFIS', 'OFL-1.0', 'OFL-1.0-no-RFN', 'OFL-1.0-RFN', 'OFL-1.1', 'OFL-1.1-no-RFN',
  'OFL-1.1-RFN', 'OGC-1.0', 'OGDL-Taiwan-1.0', 'OGL-Canada-2.0', 'OGL-UK-1.0',
  'OGL-UK-2.0', 'OGL-UK-3.0', 'OGTSL', 'OLDAP-1.1', 'OLDAP-1.2', 'OLDAP-1.3',
  'OLDAP-1.4', 'OLDAP-2.0', 'OLDAP-2.0.1', 'OLDAP-2.1', 'OLDAP-2.2', 'OLDAP-2.2.1',
  'OLDAP-2.2.2', 'OLDAP-2.3', 'OLDAP-2.4', 'OLDAP-2.5', 'OLDAP-2.6', 'OLDAP-2.7',
  'OLDAP-2.8', 'OLFL-1.3', 'OML', 'OpenPBS-2.3', 'OpenSSL', 'OpenVision', 'OPL-1.0',
  'OPL-2.1', 'OPUBL-1.0', 'OSET-PL-2.1', 'OSL-1.0', 'OSL-1.1', 'OSL-2.0',
  'OSL-2.1', 'OSL-3.0', 'Parity-6.0.0', 'Parity-7.0.0', 'PDDL-1.0', 'PHP-3.0',
  'PHP-3.01', 'Plexus', 'PolyForm-Noncommercial-1.0.0', 'PolyForm-Small-Business-1.0.0',
  'PostgreSQL', 'PSF-2.0', 'psfrag', 'psutils', 'Python-2.0', 'Python-2.0.1',
  'Qhull', 'QPL-1.0', 'QPL-1.0-INRIA-2004', 'radvd', 'Rdisc', 'RHeCos-1.1',
  'RPL-1.1', 'RPL-1.5', 'RPS-1.0', 'RSA-MD', 'RSCPL', 'Ruby', 'SAX-PD',
  'SAX-PD-2.0', 'Saxpath', 'SCEA', 'SchemeReport', 'Sendmail', 'Sendmail-8.23',
  'SGI-B-1.0', 'SGI-B-1.1', 'SGI-B-2.0', 'SGI-OpenGL', 'SGP4', 'SHL-0.5',
  'SHL-0.51', 'SimPL-2.0', 'SISSL', 'SISSL-1.2', 'Sleepycat', 'SMLNJ', 'SMPPL',
  'SNIA', 'snprintf', 'Spencer-86', 'Spencer-94', 'Spencer-99', 'SPL-1.0',
  'SSH-OpenSSH', 'SSH-short', 'SSPL-1.0', 'StandardML-NJ', 'SugarCRM-1.1.3',
  'SunPro', 'SWL', 'Symlinks', 'TAPR-OHL-1.0', 'TCL', 'TCP-wrappers', 'TermReadKey',
  'TMate', 'TORQUE-1.1', 'TOSL', 'TPDL', 'TPL-1.0', 'TTWL', 'TU-Berlin-1.0',
  'TU-Berlin-2.0', 'UCAR', 'UCL-1.0', 'Unicode-3.0', 'Unicode-DFS-2015',
  'Unicode-DFS-2016', 'Unicode-TOU', 'Unlicense', 'UPL-1.0', 'Vim', 'VOSTROM',
  'VSL-1.0', 'W3C', 'W3C-19980720', 'W3C-20150513', 'w3m', 'Watcom-1.0',
  'Widget-Workshop', 'Wsuipa', 'WTFPL', 'X11', 'X11-distribute-modifications-variant',
  'Xdebug-1.03', 'Xerox', 'Xfig', 'XFree86-1.1', 'xinetd', 'xlock', 'Xnet',
  'xpp', 'XSkat', 'YPL-1.0', 'YPL-1.1', 'Zed', 'Zend-2.0', 'Zimbra-1.3',
  'Zimbra-1.4', 'Zlib', 'zlib-acknowledgement', 'ZPL-1.1', 'ZPL-2.0', 'ZPL-2.1'
]);

const SPDX_EXCEPTIONS = new Set<string>([
  '389-exception', 'Autoconf-exception-2.0', 'Autoconf-exception-3.0',
  'Bison-exception-2.2', 'Bootloader-exception', 'Classpath-exception-2.0',
  'CLISP-exception-2.0', 'DigiRule-FOSS-exception', 'eCos-exception-2.0',
  'Fawkes-Runtime-exception', 'FLTK-exception', 'Font-exception-2.0',
  'freertos-exception-2.0', 'GCC-exception-2.0', 'GCC-exception-3.1',
  'gnu-javamail-exception', 'GPL-CC-1.0', 'i2p-gpl-java-exception',
  'Libtool-exception', 'Linux-syscall-note', 'LLVM-exception', 'LZMA-exception',
  'mif-exception', 'Nokia-Qt-exception-1.1', 'OCCT-exception-1.0',
  'OpenJDK-assembly-exception-1.0', 'openvpn-openssl-exception', 'PS-or-PDF-font-exception-20170817',
  'Qt-GPL-exception-1.0', 'Qt-LGPL-exception-1.1', 'Qwt-exception-1.0',
  'SHL-2.0', 'SHL-2.1', 'Swift-exception', 'Universal-FOSS-exception-1.0',
  'u-boot-exception-2.0', 'WxWindows-exception-3.1'
]);

function stripTrailingJsonCommas(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j < text.length && (text[j] === '}' || text[j] === ']')) {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function parseLockfile(): {
  workspaceRoot: Record<string, Record<string, string>>;
  lockPkgSet: Set<string>;
  bundledPathSet: Set<string>;
} {
  if (!fs.existsSync(BUN_LOCK_PATH)) {
    throw new Error('bun.lock not found. Run `bun install` before generating third-party notices.');
  }
  const raw = fs.readFileSync(BUN_LOCK_PATH, 'utf8');
  const parsed = JSON.parse(stripTrailingJsonCommas(raw)) as {
    workspaces?: Record<string, Record<string, Record<string, string>>>;
    packages?: Record<string, unknown[]>;
  };
  const workspaceRoot = parsed.workspaces?.[''] || {};
  const lockPkgSet = new Set<string>();
  const bundledPathSet = new Set<string>();

  for (const [pkgPath, entry] of Object.entries(parsed.packages || {})) {
    if (Array.isArray(entry) && typeof entry[0] === 'string' && entry[0].includes('@')) {
      lockPkgSet.add(entry[0]);
      const meta = entry[2] as { bundled?: boolean } | undefined;
      if (meta && typeof meta === 'object' && meta.bundled === true) {
        bundledPathSet.add(pkgPath);
      }
    }
  }

  return { workspaceRoot, lockPkgSet, bundledPathSet };
}

function verifyRootManifestMatchesLockfile(
  pkgJson: Record<string, Record<string, string>>,
  workspaceRoot: Record<string, Record<string, string>>
): string[] {
  const errors: string[] = [];
  for (const field of ['dependencies', 'devDependencies']) {
    const manifestMap = pkgJson[field] || {};
    const lockMap = workspaceRoot[field] || {};
    for (const [name, ver] of Object.entries(manifestMap)) {
      if (lockMap[name] !== ver) {
        errors.push(`package.json ${field}["${name}"] (${ver}) != bun.lock (${lockMap[name] ?? 'missing'})`);
      }
    }
    for (const [name, ver] of Object.entries(lockMap)) {
      if (manifestMap[name] !== ver) {
        errors.push(`bun.lock ${field}["${name}"] (${ver}) != package.json (${manifestMap[name] ?? 'missing'})`);
      }
    }
  }
  return errors;
}

interface SpdxToken {
  type: '(' | ')' | 'AND' | 'OR' | 'WITH' | 'ID';
  value: string;
}

function tokenizeSpdx(expr: string): SpdxToken[] {
  const tokens: SpdxToken[] = [];
  let i = 0;
  while (i < expr.length) {
    if (/\s/.test(expr[i])) {
      i++;
      continue;
    }
    if (expr[i] === '(' || expr[i] === ')') {
      tokens.push({ type: expr[i] as '(' | ')', value: expr[i] });
      i++;
      continue;
    }
    let j = i;
    while (j < expr.length && !/[\s()]/.test(expr[j])) j++;
    const word = expr.slice(i, j);
    if (word === 'AND' || word === 'OR' || word === 'WITH') {
      tokens.push({ type: word, value: word });
    } else {
      tokens.push({ type: 'ID', value: word });
    }
    i = j;
  }
  return tokens;
}

function isValidSimpleSpdxId(id: string): boolean {
  const base = id.endsWith('+') ? id.slice(0, -1) : id;
  if (SPDX_IDS.has(base)) return true;
  if (/^LicenseRef-[A-Za-z0-9.-]+$/.test(id)) return true;
  return false;
}

function parseSpdxExpression(expr: string): { valid: boolean; compound: boolean } {
  const tokens = tokenizeSpdx(expr.trim());
  if (tokens.length === 0) return { valid: false, compound: false };
  let pos = 0;
  let hasCompound = false;

  function parseOr(): boolean {
    if (!parseAnd()) return false;
    while (pos < tokens.length && tokens[pos].type === 'OR') {
      hasCompound = true;
      pos++;
      if (!parseAnd()) return false;
    }
    return true;
  }

  function parseAnd(): boolean {
    if (!parseAtom()) return false;
    while (pos < tokens.length && tokens[pos].type === 'AND') {
      hasCompound = true;
      pos++;
      if (!parseAtom()) return false;
    }
    return true;
  }

  function parseAtom(): boolean {
    if (pos >= tokens.length) return false;
    if (tokens[pos].type === '(') {
      pos++;
      if (!parseOr()) return false;
      if (pos >= tokens.length || tokens[pos].type !== ')') return false;
      pos++;
      return true;
    }
    if (tokens[pos].type !== 'ID') return false;
    const licId = tokens[pos].value;
    if (!isValidSimpleSpdxId(licId)) return false;
    pos++;
    if (pos < tokens.length && tokens[pos].type === 'WITH') {
      hasCompound = true;
      pos++;
      if (pos >= tokens.length || tokens[pos].type !== 'ID') return false;
      const excId = tokens[pos].value;
      if (!SPDX_EXCEPTIONS.has(excId) && !/^AdditionRef-[A-Za-z0-9.-]+$/.test(excId)) {
        return false;
      }
      pos++;
    }
    return true;
  }

  const ok = parseOr() && pos === tokens.length;
  return { valid: ok, compound: hasCompound };
}

function normalizeLicense(
  pkg: { license?: string | { type?: string }; licenses?: Array<string | { type?: string }> },
  pkgDir: string
): { label: string; status: string } {
  if (typeof pkg.license === 'string') {
    const trimmed = pkg.license.trim();
    if (/^SEE LICENSE IN (.+)$/i.test(trimmed)) {
      const targetRel = trimmed.replace(/^SEE LICENSE IN /i, '').trim();
      const exists = fs.existsSync(path.join(pkgDir, targetRel));
      return {
        label: trimmed,
        status: exists ? 'Declared (file ref)' : 'Invalid/Unknown'
      };
    }
    if (trimmed === 'UNLICENSED') {
      return { label: trimmed, status: 'Declared' };
    }
    const parsed = parseSpdxExpression(trimmed);
    if (!parsed.valid) {
      return { label: trimmed, status: 'Invalid/Unknown' };
    }
    return {
      label: trimmed,
      status: parsed.compound ? 'Alt/Compound' : 'Declared'
    };
  }

  if (pkg.license && typeof pkg.license === 'object' && pkg.license.type) {
    const typeStr = String(pkg.license.type).trim();
    const parsed = parseSpdxExpression(typeStr);
    return {
      label: typeStr,
      status: parsed.valid ? (parsed.compound ? 'Alt/Compound' : 'Declared') : 'Invalid/Unknown'
    };
  }

  if (Array.isArray(pkg.licenses) && pkg.licenses.length > 0) {
    const types = pkg.licenses
      .map((l) => (typeof l === 'string' ? l : l?.type))
      .filter((v): v is string => Boolean(v));
    const joined = types.join(' OR ');
    const parsed = joined ? parseSpdxExpression(joined) : { valid: false, compound: false };
    return {
      label: joined || 'Unknown',
      status: parsed.valid ? (types.length > 1 ? 'Alt/Compound' : 'Declared') : 'Invalid/Unknown'
    };
  }

  return { label: 'Unknown', status: 'Invalid/Unknown' };
}

function findRootNoticeFiles(pkgDir: string): string[] {
  const entries = fs.readdirSync(pkgDir, { withFileTypes: true });
  return entries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && NOTICE_FILE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

const packagesById = new Map<string, PackageInventoryEntry>();
const scanErrors: string[] = [];
const visitedRealDirs = new Set<string>();

function scanNodeModulesDir(dir: string): void {
  if (!fs.existsSync(dir)) return;
  let realDir: string;
  try {
    realDir = fs.realpathSync(dir);
  } catch (err) {
    scanErrors.push(`${dir}: ${(err as Error).message}`);
    return;
  }
  if (visitedRealDirs.has(realDir)) return;
  visitedRealDirs.add(realDir);

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    scanErrors.push(`${dir}: ${(err as Error).message}`);
    return;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

    if (entry.name.startsWith('@')) {
      const scopeDir = path.join(dir, entry.name);
      let scopeEntries: fs.Dirent[];
      try {
        scopeEntries = fs.readdirSync(scopeDir, { withFileTypes: true });
      } catch (err) {
        scanErrors.push(`${scopeDir}: ${(err as Error).message}`);
        continue;
      }
      for (const se of scopeEntries) {
        if (se.isDirectory() || se.isSymbolicLink()) {
          inspectPackageDir(path.join(scopeDir, se.name));
        }
      }
    } else {
      inspectPackageDir(path.join(dir, entry.name));
    }
  }
}

function inspectPackageDir(pkgDir: string): void {
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) {
    const nested = path.join(pkgDir, 'node_modules');
    if (fs.existsSync(nested)) scanNodeModulesDir(nested);
    return;
  }

  let pkg: {
    name?: string;
    version?: string;
    license?: string | { type?: string };
    licenses?: Array<string | { type?: string }>;
  };
  try {
    pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  } catch (err) {
    scanErrors.push(`${pkgJsonPath}: invalid JSON (${(err as Error).message})`);
    return;
  }

  if (!pkg.name || !pkg.version) {
    scanErrors.push(`${pkgJsonPath}: missing required name or version field`);
    return;
  }

  const key = `${pkg.name}@${pkg.version}`;
  const lockRelPath = path
    .relative(NODE_MODULES, pkgDir)
    .split(path.sep)
    .filter((seg) => seg !== 'node_modules')
    .join('/');

  const existing = packagesById.get(key);
  if (existing) {
    existing.lockPaths.add(lockRelPath);
  } else {
    const { label, status } = normalizeLicense(pkg, pkgDir);
    let noticeFiles: string[] = [];
    try {
      noticeFiles = findRootNoticeFiles(pkgDir);
    } catch (err) {
      scanErrors.push(`${pkgDir}: failed inspecting root license/notice files (${(err as Error).message})`);
    }
    packagesById.set(key, {
      name: pkg.name,
      version: pkg.version,
      license: label,
      status,
      noticeFiles,
      lockPaths: new Set([lockRelPath])
    });
  }

  const nestedNm = path.join(pkgDir, 'node_modules');
  if (fs.existsSync(nestedNm)) {
    scanNodeModulesDir(nestedNm);
  }
}

if (!fs.existsSync(PKG_JSON_PATH)) {
  console.error('Error: package.json not found in workspace root.');
  process.exit(1);
}
if (!fs.existsSync(NODE_MODULES)) {
  console.error('Error: node_modules directory not found. Run `bun install --frozen-lockfile` first.');
  process.exit(1);
}

const rootPkg = JSON.parse(fs.readFileSync(PKG_JSON_PATH, 'utf8')) as {
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const { workspaceRoot, lockPkgSet, bundledPathSet } = parseLockfile();
const manifestSyncErrors = verifyRootManifestMatchesLockfile(
  rootPkg as unknown as Record<string, Record<string, string>>,
  workspaceRoot
);
if (manifestSyncErrors.length > 0) {
  console.error('Error: package.json and bun.lock are out of sync:\n - ' + manifestSyncErrors.join('\n - '));
  process.exit(1);
}

scanNodeModulesDir(NODE_MODULES);

if (scanErrors.length > 0) {
  console.error('Error: Package metadata scan failed:\n - ' + scanErrors.join('\n - '));
  process.exit(1);
}

const sorted = Array.from(packagesById.entries())
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([, val]) => val);

const missingFromLockfile: string[] = [];
for (const pkg of sorted) {
  const key = `${pkg.name}@${pkg.version}`;
  const isLockedExact = lockPkgSet.has(key);
  const isLockedBundled = Array.from(pkg.lockPaths).every((lp) => bundledPathSet.has(lp));
  if (!isLockedExact && !isLockedBundled) {
    missingFromLockfile.push(key);
  }
}
if (missingFromLockfile.length > 0) {
  console.error(
    `Error: ${missingFromLockfile.length} installed package(s) in node_modules do not match bun.lock:\n - ` +
      missingFromLockfile.slice(0, 20).join('\n - ')
  );
  process.exit(1);
}

const invalidLicenses = sorted.filter((p) => p.status === 'Invalid/Unknown');
if (invalidLicenses.length > 0) {
  console.error(
    `Error: ${invalidLicenses.length} package(s) have invalid or unrecognized SPDX licenses:\n - ` +
      invalidLicenses.map((p) => `${p.name}@${p.version} (${p.license})`).join('\n - ')
  );
  process.exit(1);
}

const licenseCounts = new Map<string, number>();
const altOrCompound: PackageInventoryEntry[] = [];
const missingNoticeFilePkgs: PackageInventoryEntry[] = [];
let noticePresentCount = 0;

for (const item of sorted) {
  licenseCounts.set(item.license, (licenseCounts.get(item.license) || 0) + 1);
  if (item.status === 'Alt/Compound') altOrCompound.push(item);
  if (item.noticeFiles.length > 0) {
    noticePresentCount += 1;
  } else {
    missingNoticeFilePkgs.push(item);
  }
}

const sortedCounts = Array.from(licenseCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

const lines: string[] = [
  '# Third-Party Package License Inventory',
  '',
  `Generated from \`node_modules/\` verified against \`bun.lock\` (project version \`${rootPkg.version}\`, total unique installed packages: **${sorted.length}**, lockfile graph entries: **${lockPkgSet.size}**).`,
  '',
  '> **Verification Scope:** Status values (`Declared`, `Declared (file ref)`, `Alt/Compound`) reflect validated SPDX syntax from each package\'s `package.json` combined with presence checks for root license/notice files (`LICENSE*`, `LICENCE*`, `NOTICE*`, `COPYING*`). Confirm full redistribution compliance before cutting formal source or binary releases.',
  '',
  '## Summary by Declared SPDX License',
  '',
  '| Declared License | Package Count |',
  '|---|---:|'
];

for (const [lic, count] of sortedCounts) {
  lines.push(`| \`${lic}\` | ${count} |`);
}

lines.push(
  '',
  '## Audit Checks',
  '',
  `- **Invalid / Unknown Licenses:** ${invalidLicenses.length}`,
  `- **Manifest vs. Lockfile Mismatches:** 0`,
  `- **Metadata Scan Errors:** 0`,
  `- **Packages With Root \`LICENSE\`/\`NOTICE\` File:** ${noticePresentCount} / ${sorted.length}`,
  `- **Packages Without Root Notice File:** ${missingNoticeFilePkgs.length}`,
  `- **Dual / Alternative / Compound License Expressions:** ${altOrCompound.length}`,
  ''
);

if (altOrCompound.length > 0) {
  lines.push('### Alternative / Compound Expressions for Manual Election', '');
  lines.push('| Package | Version | Expression |', '|---|---|---|');
  for (const item of altOrCompound) {
    lines.push(`| \`${item.name}\` | \`${item.version}\` | \`${item.license}\` |`);
  }
  lines.push('');
}

if (missingNoticeFilePkgs.length > 0) {
  lines.push('### Packages Without Root Notice File (`LICENSE*` / `NOTICE*` / `COPYING*`)', '');
  lines.push('| Package | Version | Declared License |', '|---|---|---|');
  for (const item of missingNoticeFilePkgs) {
    lines.push(`| \`${item.name}\` | \`${item.version}\` | \`${item.license}\` |`);
  }
  lines.push('');
}

lines.push(
  '## Full Installed Package Inventory',
  '',
  '| Package | Version | Declared License | Root Notice File(s) | Status |',
  '|---|---|---|---|---|'
);

for (const item of sorted) {
  const noticeCol = item.noticeFiles.length > 0 ? item.noticeFiles.map((n) => `\`${n}\``).join(', ') : 'None';
  lines.push(`| \`${item.name}\` | \`${item.version}\` | \`${item.license}\` | ${noticeCol} | ${item.status} |`);
}

lines.push('');
fs.writeFileSync(OUT_FILE, lines.join('\n'), 'utf8');
console.log(
  `Verified ${sorted.length} unique installed packages against ${lockPkgSet.size} bun.lock entries (${invalidLicenses.length} invalid/unknown, ${altOrCompound.length} alt/compound, ${missingNoticeFilePkgs.length} without root notice files) -> THIRD_PARTY_INVENTORY.md`
);
