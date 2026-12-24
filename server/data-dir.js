/**
 * server/data-dir.js — Safe Writable Data Directory Resolution
 *
 * Uses process.env.DATA_DIR when configured and writable (e.g. /var/data on Render).
 * If the configured directory cannot be created or written due to container permissions
 * (EACCES / EPERM / EROFS), falls back cleanly to project-local ./data, then os.tmpdir().
 */

import { mkdirSync, accessSync, constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.join(__dirname, '../data');

let cachedDataDir = null;
let warnedUnwritableEnv = false;

function isWritableDirectory(dirPath) {
  try {
    mkdirSync(dirPath, { recursive: true });
    accessSync(dirPath, constants.R_OK | constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveDataDir(configuredDir = process.env.DATA_DIR) {
  if (cachedDataDir) {
    return cachedDataDir;
  }

  const trimmed = typeof configuredDir === 'string' ? configuredDir.trim() : '';
  if (trimmed) {
    const resolvedEnvDir = path.resolve(trimmed);
    if (isWritableDirectory(resolvedEnvDir)) {
      cachedDataDir = resolvedEnvDir;
      return cachedDataDir;
    }
    if (!warnedUnwritableEnv) {
      warnedUnwritableEnv = true;
      console.warn(
        `[data-dir] DATA_DIR "${resolvedEnvDir}" is not writable in this environment; falling back to "${DEFAULT_DATA_DIR}".`
      );
    }
  }

  if (isWritableDirectory(DEFAULT_DATA_DIR)) {
    cachedDataDir = DEFAULT_DATA_DIR;
    return cachedDataDir;
  }

  const tempFallback = path.join(os.tmpdir(), 'haggle-data');
  mkdirSync(tempFallback, { recursive: true });
  cachedDataDir = tempFallback;
  console.warn(`[data-dir] Local data directory is not writable; using temp directory "${tempFallback}".`);
  return cachedDataDir;
}
