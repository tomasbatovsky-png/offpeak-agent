import fs from 'node:fs';
import path from 'node:path';

/** Names the app may store. Values never leave this process except in an agent child's environment. */
export const SECRET_NAMES = ['hubBearer', 'anthropicKey'];

/**
 * Secrets encrypted with Electron safeStorage (OS keychain / DPAPI / libsecret). When encryption is not available,
 * or Linux falls back to its plain-text backend, nothing is stored: the seller sets the variables themselves.
 * @param {{safeStorage: object, file: string, platform?: string}} options
 */
export function createSecretStore({ safeStorage, file, platform = process.platform }) {
  function available() {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text') return false;
    return true;
  }
  function read() {
    try {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }
  function write(values) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(values), { mode: 0o600 });
    fs.renameSync(temp, file);
  }
  function known(name) {
    if (!SECRET_NAMES.includes(name)) throw new Error('Unknown secret name.');
  }
  return {
    available,
    set(name, value) {
      known(name);
      if (typeof value !== 'string' || !value) throw new Error('Empty secret.');
      if (!available()) return false;
      write({ ...read(), [name]: safeStorage.encryptString(value).toString('base64') });
      return true;
    },
    get(name) {
      known(name);
      if (!available()) return null;
      const stored = read()[name];
      if (typeof stored !== 'string') return null;
      try { return safeStorage.decryptString(Buffer.from(stored, 'base64')) || null; } catch { return null; }
    },
    has(name) {
      return this.get(name) !== null;
    },
    /** 'stored', 'missing', 'unreadable' (stored but cannot be decrypted, e.g. a denied macOS keychain prompt) or 'unavailable'. */
    status(name) {
      known(name);
      if (!available()) return 'unavailable';
      if (typeof read()[name] !== 'string') return 'missing';
      return this.get(name) === null ? 'unreadable' : 'stored';
    },
    delete(name) {
      known(name);
      const values = read();
      if (!Object.hasOwn(values, name)) return;
      delete values[name];
      write(values);
    },
  };
}
