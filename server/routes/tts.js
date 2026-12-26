/**
 * server/routes/tts.js — Text-to-Speech via Piper (local, offline, Windows only)
 *
 * POST /api/tts
 * Body: { text: string }
 * Response: audio/wav binary
 *
 * Requires: Piper TTS installed at tools/piper/piper.exe
 * Voice model: tools/piper/en_US-jenny-medium.onnx
 */

import express from 'express';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const router = express.Router();

function getConfig() {
  try {
    const cfgPath = path.join(__dirname, '../../chatbot-config.json');
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch {
    return {
      piper: {
        exePath: './tools/piper/piper.exe',
        modelPath: './tools/piper/en_US-amy-medium.onnx',
        enabled: true
      }
    };
  }
}

const ttsRateMap = new Map();
const MAX_TTS_RATE_ENTRIES = 2000;
function checkTtsRateLimit(ip) {
  const now = Date.now();
  const window = 60 * 1000;
  const key = String(ip || 'unknown');
  if (!ttsRateMap.has(key) && ttsRateMap.size >= MAX_TTS_RATE_ENTRIES) {
    for (const [k, list] of ttsRateMap.entries()) {
      const recent = list.filter(t => now - t < window);
      if (recent.length === 0) ttsRateMap.delete(k);
      else ttsRateMap.set(k, recent);
    }
    if (ttsRateMap.size >= MAX_TTS_RATE_ENTRIES) {
      const oldest = ttsRateMap.keys().next().value;
      if (oldest !== undefined) ttsRateMap.delete(oldest);
    }
  }
  const times = (ttsRateMap.get(key) || []).filter(t => now - t < window);
  times.push(now);
  ttsRateMap.set(key, times);
  return times.length <= 20;
}

const ttsCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, list] of ttsRateMap.entries()) {
    const recent = list.filter(t => now - t < 60 * 1000);
    if (recent.length === 0) ttsRateMap.delete(k);
    else ttsRateMap.set(k, recent);
  }
}, 5 * 60 * 1000);
if (ttsCleanupTimer.unref) ttsCleanupTimer.unref();

const PROJECT_ROOT = path.resolve(__dirname, '../../');

function getPiperStatus() {
  if (process.platform !== 'win32') {
    return { available: false, reason: 'unsupported_platform' };
  }
  const config = getConfig();
  const piperExe = path.resolve(PROJECT_ROOT, String(config.piper?.exePath || './tools/piper/piper.exe'));
  const piperModel = path.resolve(PROJECT_ROOT, String(config.piper?.modelPath || './tools/piper/en_US-amy-medium.onnx'));
  const rootPrefix = PROJECT_ROOT.endsWith(path.sep) ? PROJECT_ROOT : PROJECT_ROOT + path.sep;
  if (!piperExe.startsWith(rootPrefix) || !piperModel.startsWith(rootPrefix)) {
    return { available: false, reason: 'invalid_config' };
  }
  if (!config.piper?.enabled || !fs.existsSync(piperExe) || !fs.existsSync(piperModel)) {
    return { available: false, reason: 'not_installed' };
  }
  return { available: true, piperExe, piperModel };
}

router.get('/status', (_req, res) => {
  const status = getPiperStatus();
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ available: status.available, fallback: !status.available });
});

router.post('/', async (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  if (!checkTtsRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many TTS requests. Please wait.' });
  }

  const { text } = req.body || {};
  if (!text || typeof text !== 'string') {
    return res.status(400).json({ error: 'text is required' });
  }

  const safeText = text.slice(0, 500).replace(/[<>]/g, '');

  const status = getPiperStatus();
  if (!status.available) {
    return res.status(200).json({
      ok: false,
      available: false,
      message: 'Use browser speechSynthesis as fallback',
      fallback: true
    });
  }
  const { piperExe, piperModel } = status;

  const tmpFile = path.join(tmpdir(), `haggle-tts-${randomUUID()}.wav`);

  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(piperExe, [
        '--model', piperModel,
        '--output_file', tmpFile
      ]);

      // Timeout after 10 seconds
      const timer = setTimeout(() => {
        proc.kill();
        reject(new Error('Piper TTS timed out'));
      }, 10000);

      let stderr = '';
      proc.stderr.on('data', d => { stderr += d.toString(); });
      proc.on('close', code => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`Piper exited ${code}: ${stderr.slice(0, 300)}`));
      });
      proc.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });

      proc.stdin.write(safeText);
      proc.stdin.end();
    });

    const audio = fs.readFileSync(tmpFile);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', audio.length);
    res.send(audio);
  } catch (err) {
    console.error('[tts] Piper error:', err.message);
    res.status(500).json({ error: 'TTS generation failed', fallback: true });
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
});

export default router;
