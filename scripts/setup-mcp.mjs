import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { fileURLToPath } from 'node:url';
import { GH_VERSION, githubMcpPaths, ensureGithubMcpBinary } from './mcp-github.mjs';

// Autoconexión de MCPs: deja operativos supabase, github, stripe, context7 y
// playwright en CUALQUIER máquina (Windows/macOS/Linux) sin pasos manuales,
// salvo los OAuth de navegador que exigen un clic del usuario.
// Uso: node scripts/setup-mcp.mjs [--check] [--force]   (--check solo diagnostica)
// El binario de GitHub y su lanzador viven en scripts/mcp-github.mjs, que se
// autodescarga en la primera conexión: la config nunca depende de que el
// binario ya esté bajado ni de rutas absolutas de otra máquina.

const CHECK_ONLY = process.argv.includes('--check');
const PROJECT_REF = 'jkjifmrrlyncuwpjhxvk';
const HOME = os.homedir();
const { configDir: CONFIG_DIR, binDir: BIN_DIR, launcherPath: LAUNCHER_PATH, exePath } = githubMcpPaths();
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';

const results = [];
const ok = (name, detail = '') => {
  results.push({ name, status: 'OK', detail });
  console.log(`  ✅ ${name}${detail ? ` — ${detail}` : ''}`);
};
const warn = (name, detail = '') => {
  results.push({ name, status: 'PENDIENTE', detail });
  console.log(`  ⚠️ ${name}${detail ? ` — ${detail}` : ''}`);
};
const bad = (name, detail = '') => {
  results.push({ name, status: 'FALLO', detail });
  console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
};

function sh(cmd, options = {}) {
  try {
    return { ok: true, out: execSync(cmd, { encoding: 'utf8', stdio: 'pipe', ...options }).trim() };
  } catch (e) {
    return { ok: false, out: String((e && e.stdout) || e.message).trim() };
  }
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'genyoga-setup-mcp' } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

function endpointAlive(url) {
  return new Promise((resolve) => {
    const req = https.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeout: 15000 }, (res) => {
      // 422 = el servidor respondió y validó el cuerpo vacío (p. ej. Stripe): alcanzable.
      resolve([200, 400, 401, 403, 422].includes(res.statusCode));
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end('{}');
  });
}

// El `opencode` del PATH puede ser el CLI 1.x de npm, incompatible con la DB
// v2 de la app desktop ("Database is not empty and has no session table").
// Para gestionar OAuth hay que usar el CLI v2 que trae la propia app desktop.
function findDesktopCli() {
  if (!IS_WIN) return null;
  const appData = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
  const cliRoot = path.join(appData, 'ai.opencode.desktop', 'cli');
  try {
    const versions = fs
      .readdirSync(cliRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const v of versions) {
      const exe = path.join(cliRoot, v, 'opencode-cli.exe');
      if (fs.existsSync(exe)) return exe;
    }
  } catch {}
  return null;
}

function resolveMcpCli() {
  const desktop = findDesktopCli();
  if (desktop) return desktop;
  const v = sh('opencode --version');
  const major = v.ok ? Number((v.out.match(/(\d+)\.\d+\.\d+/) || [])[1]) : NaN;
  return Number.isFinite(major) && major >= 2 ? 'opencode' : null;
}

function runMcpList(cli) {
  const r = spawnSync(cli, ['mcp', 'list'], { encoding: 'utf8', timeout: 120000 });
  return `${r.stdout || ''}\n${r.stderr || ''}`;
}

function runMcpLogout(cli, name) {
  const r = spawnSync(cli, ['mcp', 'logout', name], { encoding: 'utf8', timeout: 60000 });
  return r.status === 0;
}

// Estado OAuth real de un servidor remoto según `mcp list`. Si está en
// "failed" (p. ej. refresh token ya inexistente en el servidor: Supabase
// responde 404 "No such refresh token found" y OpenCode lo muestra como
// server_error/temporarily_unavailable), reparación = borrar la credencial
// muerta y pedir 1 clic OAuth en /mcps. En --check no se toca nada.
function reportOauthStatus(cli, name) {
  const label = `${name} OAuth`;
  const listOut = runMcpList(cli);
  const line = (listOut.match(new RegExp(`^[^\\n]*\\b${name}\\b[^\\n]*$`, 'm')) || [''])[0].trim();
  if (/connected/.test(line) && !/failed|needs/.test(line)) {
    ok(label, line.replace(/^[^\w]*/, ''));
  } else if (/needs authentication/.test(line)) {
    warn(label, `sin sesión: /mcps → ${name} → iniciar sesión (navegador)`);
  } else if (/failed/.test(line)) {
    if (CHECK_ONLY) {
      warn(label, `credencial rechazada (${line}); se borraría con ejecución completa y luego /mcps → iniciar sesión`);
    } else if (runMcpLogout(cli, name)) {
      warn(label, `credencial muerta eliminada; inicia sesión en /mcps → ${name} (navegador)`);
    } else {
      bad(label, `${line}; borra la credencial con: "${cli}" mcp logout ${name}`);
    }
  } else if (line) {
    warn(label, line);
  } else {
    warn(label, 'no aparece en `mcp list`; revisa la config del paso 5');
  }
}

console.log('\n🔌 SETUP-MCP: autoconexión de MCPs\n');

// 1. Requisitos
console.log('--- 1. Requisitos ---');
const node = sh('node --version');
node.ok ? ok('node', node.out) : bad('node', 'instala Node.js LTS');
const npx = sh(IS_WIN ? 'npx --version' : 'npx --version');
npx.ok ? ok('npx', npx.out) : bad('npx', 'reinstala Node.js con npm');
const gh = sh('gh --version');
gh.ok ? ok('gh CLI', gh.out.split('\n')[0]) : warn('gh CLI', 'instala GitHub CLI para auto-auth de GitHub');

// 2. Directorios
console.log('\n--- 2. Directorios ---');
fs.mkdirSync(CONFIG_DIR, { recursive: true });
fs.mkdirSync(BIN_DIR, { recursive: true });
ok('config dir', CONFIG_DIR);
ok('bin dir', BIN_DIR);

// 3. Binario oficial de GitHub MCP (por plataforma; si falta, se autodescarga)
console.log('\n--- 3. Binario GitHub MCP ---');
if (CHECK_ONLY) {
  if (fs.existsSync(exePath) && fs.statSync(exePath).size > 1_000_000) ok('github-mcp-server', `present (${GH_VERSION})`);
  else warn('github-mcp-server', 'no descargado (modo --check); el lanzador lo bajaría en la primera conexión');
} else {
  try {
    await ensureGithubMcpBinary({ force: process.argv.includes('--force') });
    ok('github-mcp-server', `${GH_VERSION} → ${exePath}`);
  } catch (e) {
    bad('github-mcp-server', `descarga fallida: ${e.message}`);
  }
}

// 4. Auth de GitHub: reutiliza gh (cero navegador)
console.log('\n--- 4. Auth GitHub (vía gh, sin navegador) ---');
let tokenOk = false;
if (gh.ok) {
  const who = sh('gh auth status');
  if (who.ok) {
    ok('gh autenticado', (who.out.split('\n')[1] || '').trim());
    if (!CHECK_ONLY) {
      const t = sh('gh auth token');
      if (t.ok && t.out.length > 10) {
        if (IS_WIN) {
          const r = spawnSync('powershell', ['-NoProfile', '-Command', `[Environment]::SetEnvironmentVariable('GITHUB_PERSONAL_ACCESS_TOKEN', (gh auth token), 'User')`], { encoding: 'utf8' });
          tokenOk = r.status === 0;
        } else {
          const shell = process.env.SHELL || '';
          const rc = shell.includes('zsh') ? path.join(HOME, '.zshrc') : path.join(HOME, '.bashrc');
          let content = '';
          try {
            content = fs.readFileSync(rc, 'utf8');
          } catch {}
          content = content.replace(/^export GITHUB_PERSONAL_ACCESS_TOKEN=.*$/m, '').trim() + '\n';
          fs.writeFileSync(rc, `${content}export GITHUB_PERSONAL_ACCESS_TOKEN="$(gh auth token)"\n`);
          tokenOk = true;
        }
        tokenOk ? ok('GITHUB_PERSONAL_ACCESS_TOKEN persistido', IS_WIN ? 'setx (reinicia sesión)' : 'rc + reinicia terminal') : bad('persistir token', 'ponlo a mano');
      } else bad('leer token de gh', 'revisa gh auth status');
    } else {
      warn('token', 'se persistiría al ejecutar sin --check');
    }
  } else warn('gh sin login', 'ejecuta: gh auth login (una vez por máquina)');
} else warn('gh ausente', 'sin gh no hay auto-auth; instala GitHub CLI');

// 5. Escribir opencode.json (proyecto + global), preservando lo existente.
//    Proyecto → lanzador relativo (portátil entre máquinas, se sincroniza con
//    OneDrive); global → copia del lanzador con ruta absoluta de ESTA máquina.
console.log('\n--- 5. opencode.json ---');
try {
  fs.mkdirSync(BIN_DIR, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts', 'mcp-github.mjs'), LAUNCHER_PATH);
  ok('lanzador github-mcp', LAUNCHER_PATH);
} catch (e) {
  bad('lanzador github-mcp', `no se pudo copiar: ${e.message}`);
}
const remoteServers = {
  supabase: {
    type: 'remote',
    url: `https://mcp.supabase.com/mcp?project_ref=${PROJECT_REF}&features=docs%2Caccount%2Cdatabase%2Cdebugging%2Cdevelopment%2Cfunctions%2Cbranching`,
  },
  stripe: { type: 'remote', url: 'https://mcp.stripe.com/' },
  context7: { type: 'remote', url: 'https://mcp.context7.com/mcp/' },
  playwright: {
    type: 'local',
    command: ['npx', '-y', '@playwright/mcp@latest'],
    timeout: { startup: 90000 },
  },
};
const serversFor = (githubCommand) => ({
  ...remoteServers,
  github: {
    type: 'local',
    command: githubCommand,
    cwd: '.',
    environment: { GITHUB_PERSONAL_ACCESS_TOKEN: '{env:GITHUB_PERSONAL_ACCESS_TOKEN}' },
    timeout: { startup: 60000 },
  },
});
const targets = [
  { file: path.join(ROOT, 'opencode.json'), command: ['node', 'scripts/mcp-github.mjs'] },
  { file: path.join(CONFIG_DIR, 'opencode.json'), command: ['node', LAUNCHER_PATH] },
];
for (const { file, command } of targets) {
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  cfg.$schema = 'https://opencode.ai/config.json';
  cfg.mcp = cfg.mcp || {};
  cfg.mcp.servers = { ...(cfg.mcp.servers || {}), ...serversFor(command) };
  if (!CHECK_ONLY) {
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
    ok(path.relative(ROOT, file) || file, '5 servidores (github vía lanzador portátil)');
  } else warn(file, 'se escribiría sin --check');
}

// 6. Verificación extremo a extremo
console.log('\n--- 6. Verificación ---');
// Estado real de la sesión OAuth (no solo que el endpoint responda).
const mcpCli = resolveMcpCli();
if (!mcpCli) {
  warn('OAuth remoto', 'sin CLI v2 localizado (app desktop); usa /mcps → supabase/stripe → iniciar sesión');
} else {
  reportOauthStatus(mcpCli, 'supabase');
  reportOauthStatus(mcpCli, 'stripe');
}
(await endpointAlive('https://mcp.supabase.com/mcp')) ? ok('supabase remoto alcanzable', 'endpoint responde (401 sin token es correcto)') : bad('supabase remoto', 'revisa red/proxy');
(await endpointAlive('https://mcp.stripe.com/')) ? ok('stripe remoto alcanzable', 'endpoint responde (401/422 sin token es correcto)') : bad('stripe remoto', 'revisa red/proxy');
(await endpointAlive('https://mcp.context7.com/mcp')) ? ok('context7 remoto alcanzable', 'sin login') : bad('context7 remoto', 'revisa red/proxy');
if (fs.existsSync(exePath)) {
  const h = sh(`"${exePath}" --help`);
  h.ok && h.out.includes('stdio') ? ok('github binario habla MCP', 'stdio OK') : bad('github binario', 're-descarga con --force');
} else bad('github binario', 'no existe');
sh('npx -y @playwright/mcp@latest --version').ok ? ok('playwright npx', 'paquete verificado') : warn('playwright npx', 'se descargará al primer uso');

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
const pending = results.filter((r) => r.status !== 'OK');
if (pending.length === 0) console.log('🎉 Todo conectado. Reinicia la sesión de OpenCode y verifica en /mcps.');
else {
  console.log(`⚠️ ${pending.length} punto(s) requieren tu acción (una vez por máquina):`);
  for (const p of pending) console.log(`   • ${p.name}: ${p.detail}`);
  console.log('   OAuth (supabase/stripe/github-remoto): /mcps → seleccionar → iniciar sesión.');
}
console.log('');
