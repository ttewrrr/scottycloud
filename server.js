const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

const CONFIG = {
  serverDir: process.env.MC_DIR || path.join(__dirname, 'minecraft-server'),
  jarName: process.env.MC_JAR || 'server.jar',
  minMemory: process.env.MC_MIN_MEM || '1G',
  maxMemory: process.env.MC_MAX_MEM || '2G',
};

let mcProcess = null;
let logBuffer = [];
const MAX_BUFFER = 500;

function normalizeJarName(name) {
  return String(name || '').trim().toLowerCase();
}

function isJarCommand(commandLine, jarName) {
  if (typeof commandLine !== 'string') return false;
  const lower = commandLine.toLowerCase();
  const target = normalizeJarName(jarName);
  return lower.includes('java') && lower.includes('-jar') && lower.includes(target);
}

function parseProcessCommandLine(line, jarName) {
  const commandLine = typeof line === 'string' ? line : (line && line.commandLine) ? line.commandLine : '';
  return isJarCommand(commandLine, jarName);
}

function isJavaServerRunning(processEntries, jarName) {
  if (typeof processEntries === 'string') return parseProcessCommandLine(processEntries, jarName);
  if (!Array.isArray(processEntries)) return false;
  return processEntries.some((entry) => parseProcessCommandLine(entry, jarName));
}

function getProcessEntries() {
  try {
    if (process.platform === 'win32') {
      const output = execSync(
        'powershell -NoProfile -Command "Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"',
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      );
      const data = JSON.parse(output || '[]');
      if (!Array.isArray(data)) return [];
      return data
        .map((item) => ({ pid: Number(item.ProcessId), commandLine: String(item.CommandLine || '') }))
        .filter((item) => Number.isFinite(item.pid));
    }

    const output = execSync('ps -eo pid,args=', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const lines = (output || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines
      .map((line) => {
        const match = line.match(/^\s*(\d+)\s+(.*)$/);
        if (!match) return null;
        return { pid: Number(match[1]), commandLine: match[2] || '' };
      })
      .filter(Boolean);
  } catch (error) {
    return [];
  }
}

function getMatchingServerProcesses() {
  return getProcessEntries().filter((entry) => isJarCommand(entry.commandLine, CONFIG.jarName));
}

function isServerRunning() {
  if (mcProcess && mcProcess.exitCode === null) return true;
  return getMatchingServerProcesses().length > 0;
}

function getStatus() {
  return isServerRunning() ? 'running' : 'stopped';
}

function broadcast(type, data) {
  const payload = JSON.stringify({ type, data });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  });
}

function pushLog(text) {
  logBuffer.push(text);
  if (logBuffer.length > MAX_BUFFER) logBuffer.shift();
  broadcast('log', text);
}

function sendStatus() {
  broadcast('status', getStatus());
}

function forceKillPid(pid) {
  if (!Number.isFinite(pid)) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' });
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch (error) {
    // ignore kill errors
  }
}

function forceStopServer() {
  if (mcProcess && mcProcess.exitCode === null) {
    try {
      mcProcess.kill('SIGKILL');
    } catch (error) {
      // ignore
    }
  }

  getMatchingServerProcesses().forEach((entry) => forceKillPid(entry.pid));
  mcProcess = null;
  sendStatus();
}

function eulaPath() {
  return path.join(CONFIG.serverDir, 'eula.txt');
}

function checkEula() {
  const p = eulaPath();
  if (!fs.existsSync(p)) return false;
  return /eula\s*=\s*true/i.test(fs.readFileSync(p, 'utf8'));
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'status', data: getStatus() }));
  ws.send(JSON.stringify({ type: 'history', data: logBuffer }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'command' && mcProcess && mcProcess.exitCode === null) {
        mcProcess.stdin.write(msg.data + '\n');
        pushLog(`[dashboard] > ${msg.data}`);
      }
    } catch (error) {
      // ignore malformed messages
    }
  });
});

app.get('/api/status', (req, res) => {
  const jarPath = path.join(CONFIG.serverDir, CONFIG.jarName);
  res.json({
    status: getStatus(),
    eulaAccepted: checkEula(),
    jarFound: fs.existsSync(jarPath),
    serverDir: CONFIG.serverDir,
    jarName: CONFIG.jarName,
    minMemory: CONFIG.minMemory,
    maxMemory: CONFIG.maxMemory,
  });
});

app.post('/api/accept-eula', (req, res) => {
  if (!fs.existsSync(CONFIG.serverDir)) fs.mkdirSync(CONFIG.serverDir, { recursive: true });
  fs.writeFileSync(eulaPath(), 'eula=true\n');
  res.json({ ok: true });
});

app.post('/api/start', (req, res) => {
  if (isServerRunning()) {
    return res.status(400).json({ error: 'Server already running' });
  }

  const jarPath = path.join(CONFIG.serverDir, CONFIG.jarName);
  if (!fs.existsSync(jarPath)) {
    return res.status(400).json({ error: `Jar not found at ${jarPath}.` });
  }
  if (!checkEula()) {
    return res.status(400).json({ error: 'EULA not accepted yet.' });
  }

  const args = ['-Xms' + CONFIG.minMemory, '-Xmx' + CONFIG.maxMemory, '-jar', CONFIG.jarName, 'nogui'];
  pushLog('[dashboard] Starting server...');
  mcProcess = spawn('java', args, { cwd: CONFIG.serverDir });

  mcProcess.stdout.on('data', (data) => {
    data.toString().split(/\r?\n/).filter(Boolean).forEach((line) => pushLog(line));
  });

  mcProcess.stderr.on('data', (data) => {
    data.toString().split(/\r?\n/).filter(Boolean).forEach((line) => pushLog('[stderr] ' + line));
  });

  mcProcess.on('exit', (code) => {
    pushLog(`[dashboard] Server process exited with code ${code}`);
    mcProcess = null;
    sendStatus();
  });

  mcProcess.on('error', (err) => {
    pushLog(`[dashboard] Failed to start: ${err.message}`);
    mcProcess = null;
    sendStatus();
  });

  sendStatus();
  res.json({ ok: true });
});

app.post('/api/stop', (req, res) => {
  if (!isServerRunning()) {
    return res.status(400).json({ error: 'Server not running' });
  }

  pushLog('[dashboard] Stopping server...');
  if (mcProcess && mcProcess.exitCode === null) {
    try {
      mcProcess.stdin.write('stop\n');
    } catch (error) {
      // ignore
    }
  }
  setTimeout(() => {
    if (isServerRunning()) forceStopServer();
  }, 15000);
  res.json({ ok: true });
});

app.post('/api/force-stop', (req, res) => {
  if (!isServerRunning()) {
    return res.status(400).json({ error: 'Server not running' });
  }

  pushLog('[dashboard] Force stopping server...');
  forceStopServer();
  res.json({ ok: true });
});

app.post('/api/command', (req, res) => {
  const { command } = req.body || {};
  if (!isServerRunning()) return res.status(400).json({ error: 'Server not running' });
  if (!command) return res.status(400).json({ error: 'No command provided' });
  if (!mcProcess) return res.status(400).json({ error: 'No managed process available for this command.' });

  mcProcess.stdin.write(command + '\n');
  pushLog(`[dashboard] > ${command}`);
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`MC Dashboard running at http://localhost:${PORT}`);
    console.log(`Managing server dir: ${CONFIG.serverDir}`);
  });
}

module.exports = {
  CONFIG,
  getProcessEntries,
  getMatchingServerProcesses,
  isJarCommand,
  parseProcessCommandLine,
  isJavaServerRunning,
  isServerRunning,
  forceStopServer,
  app,
  server,
};
