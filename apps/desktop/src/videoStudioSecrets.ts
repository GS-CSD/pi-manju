import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export type SecretStore = {
  set(value: string, id?: string): Promise<string>;
  get(reference: string): Promise<string | undefined>;
  delete(reference: string): Promise<void>;
};

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
};

export type MemorySecretStoreOptions = { createId?: () => string };
export type ElectronSecretStoreOptions = MemorySecretStoreOptions & {
  safeStorage: SafeStorageLike;
  filePath: string;
  env: Readonly<Record<string, string | undefined>>;
};

/** Create the local preview's encryption key once, without ever storing provider credentials in plaintext. */
export function ensureFileSecretKey(filePath: string): void {
  if (existsSync(filePath)) return;
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${randomBytes(32).toString("hex")}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") chmodSync(filePath, 0o600);
}

type PersistedSecrets = {
  version: 1;
  encrypted: Record<string, string>;
};

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SECRET_REFERENCE = /^secret:([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const ENV_REFERENCE = /^env:([A-Za-z_][A-Za-z0-9_]*)$/;

function safeId(value: string): string {
  const id = value.trim();
  if (!SAFE_ID.test(id)) throw new Error("Secret identifier is not safe.");
  return id;
}

function secretValue(value: string): string {
  const secret = value.trim();
  if (!secret) throw new Error("Secret value must not be empty.");
  return secret;
}

function nextReference(id: string | undefined, createId: () => string): string {
  return `secret:${safeId(id ?? createId())}`;
}

function emptySecrets(): PersistedSecrets {
  return { version: 1, encrypted: {} };
}

function parsePersistedSecrets(value: unknown): PersistedSecrets {
  if (!value || typeof value !== "object") throw new Error("Encrypted secret store is malformed.");
  const source = value as Partial<PersistedSecrets>;
  if (source.version !== 1 || !source.encrypted || typeof source.encrypted !== "object") {
    throw new Error("Encrypted secret store is malformed.");
  }
  const encrypted: Record<string, string> = {};
  for (const [id, payload] of Object.entries(source.encrypted)) {
    safeId(id);
    if (typeof payload !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) {
      throw new Error("Encrypted secret store contains an invalid payload.");
    }
    encrypted[id] = payload;
  }
  return { version: 1, encrypted };
}

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

async function exists(filePath: string): Promise<boolean> {
  try { await stat(filePath); return true; }
  catch (error) { if (isMissing(error)) return false; throw error; }
}

async function loadSecrets(filePath: string): Promise<PersistedSecrets> {
  try {
    return parsePersistedSecrets(JSON.parse(await readFile(filePath, "utf8")) as unknown);
  } catch (error) {
    if (isMissing(error)) return emptySecrets();
    throw error;
  }
}

async function atomicWriteSecrets(filePath: string, secrets: PersistedSecrets): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${randomUUID()}`;
  const temporaryPath = `${filePath}.${suffix}.tmp`;
  const backupPath = `${filePath}.bak`;
  await writeFile(temporaryPath, `${JSON.stringify(secrets, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") await chmod(temporaryPath, 0o600);
  try {
    await rm(backupPath, { force: true });
    if (await exists(filePath)) await rename(filePath, backupPath);
    await rename(temporaryPath, filePath);
    await rm(backupPath, { force: true });
  } catch (error) {
    if (!(await exists(filePath)) && (await exists(backupPath))) await rename(backupPath, filePath);
    throw error;
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

function serialQueue() {
  let pending = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation, operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  };
}

// CurrentUser DPAPI: neither plaintext nor a decryption key is persisted.
function windowsProtect(value: string, decrypt: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $b=[Convert]::FromBase64String($v); $r=[Security.Cryptography.ProtectedData]::${decrypt ? "Unprotect" : "Protect"}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($r))`;
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("Secure storage timed out.")); }, 15_000);
    child.stdout.on("data", chunk => { output += chunk.toString(); });
    child.stderr.resume(); // Never expose subprocess input or errors containing credentials.
    child.stdin.on("error", () => undefined);
    child.on("error", () => { clearTimeout(timer); reject(new Error("Windows secure storage is unavailable.")); });
    child.on("close", code => {
      clearTimeout(timer);
      if (code !== 0 || !output || !/^[A-Za-z0-9+/]*={0,2}$/.test(output)) reject(new Error("Windows secure storage failed."));
      else resolve(output);
    });
    child.stdin.end(value);
  });
}

export function createWindowsSecretStore(filePath: string): SecretStore {
  const enqueue = serialQueue();
  return {
    set(value, id) {
      return enqueue(async () => {
        const reference = nextReference(id, randomUUID);
        const encrypted = await windowsProtect(Buffer.from(secretValue(value), "utf8").toString("base64"), false);
        const stored = await loadSecrets(filePath);
        stored.encrypted[reference.slice(7)] = encrypted;
        await atomicWriteSecrets(filePath, stored);
        return reference;
      });
    },
    get(reference) {
      return enqueue(async () => {
        const match = reference.match(SECRET_REFERENCE);
        if (!match) return undefined;
        const payload = (await loadSecrets(filePath)).encrypted[match[1]];
        return payload ? Buffer.from(await windowsProtect(payload, true), "base64").toString("utf8") : undefined;
      });
    },
    delete(reference) {
      return enqueue(async () => {
        const match = reference.match(SECRET_REFERENCE);
        if (!match) return;
        const stored = await loadSecrets(filePath);
        delete stored.encrypted[match[1]];
        await atomicWriteSecrets(filePath, stored);
      });
    }
  };
}

export function createMemorySecretStore(options: MemorySecretStoreOptions = {}): SecretStore {
  const values = new Map<string, string>();
  const createId = options.createId ?? randomUUID;
  return {
    async set(value, id) {
      const reference = nextReference(id, createId);
      values.set(reference, secretValue(value));
      return reference;
    },
    async get(reference) {
      return values.get(reference);
    },
    async delete(reference) {
      values.delete(reference);
    }
  };
}

/** Local-container secret store. Keep its 32-byte key outside the data directory. */
export function createFileSecretStore(filePath: string, keyPath: string): SecretStore {
  const enqueue = serialQueue();
  let keyPromise: Promise<Buffer> | undefined;
  const key = () => {
    keyPromise ??= (async () => {
      const info = await stat(keyPath);
      if (process.platform !== "win32" && (info.mode & 0o077) !== 0 && process.env.JARVIS_SECRET_KEY_ALLOW_INSECURE_FILE !== "1") {
        throw new Error("Secret master key permissions must be restricted to the current user.");
      }
      const encoded = (await readFile(keyPath, "utf8")).trim();
      if (!/^[a-f0-9]{64}$/i.test(encoded)) throw new Error("Secret master key file is invalid.");
      return Buffer.from(encoded, "hex");
    })().catch(() => { throw new Error("Secret master key is unavailable or invalid."); });
    return keyPromise;
  };
  const encrypt = async (value: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", await key(), iv);
    const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
  };
  const decrypt = async (payload: string) => {
    try {
      const value = Buffer.from(payload, "base64");
      if (value.length < 29) throw new Error("invalid ciphertext");
      const decipher = createDecipheriv("aes-256-gcm", await key(), value.subarray(0, 12));
      decipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
      throw new Error("Encrypted secret could not be decrypted with the configured master key.");
    }
  };
  return {
    set(value, id) {
      return enqueue(async () => {
        const reference = nextReference(id, randomUUID);
        const stored = await loadSecrets(filePath);
        stored.encrypted[reference.slice(7)] = await encrypt(secretValue(value));
        await atomicWriteSecrets(filePath, stored);
        return reference;
      });
    },
    get(reference) {
      return enqueue(async () => {
        const match = reference.match(SECRET_REFERENCE);
        if (!match) return undefined;
        const payload = (await loadSecrets(filePath)).encrypted[match[1]];
        return payload ? decrypt(payload) : undefined;
      });
    },
    delete(reference) {
      return enqueue(async () => {
        const match = reference.match(SECRET_REFERENCE);
        if (!match) return;
        const stored = await loadSecrets(filePath);
        delete stored.encrypted[match[1]];
        await atomicWriteSecrets(filePath, stored);
      });
    }
  };
}

export function createElectronSecretStore(options: ElectronSecretStoreOptions): SecretStore {
  const createId = options.createId ?? randomUUID;
  const enqueue = serialQueue();
  return {
    set(value, id) {
      return enqueue(async () => {
        if (!options.safeStorage.isEncryptionAvailable()) {
          throw new Error("Secure secret storage is unavailable.");
        }
        const secret = secretValue(value);
        const reference = nextReference(id, createId);
        const secretId = reference.slice("secret:".length);
        const stored = await loadSecrets(options.filePath);
        stored.encrypted[secretId] = options.safeStorage.encryptString(secret).toString("base64");
        await atomicWriteSecrets(options.filePath, stored);
        return reference;
      });
    },

    async get(reference) {
      await enqueue(async () => undefined);
      const envMatch = reference.match(ENV_REFERENCE);
      if (envMatch) return options.env[envMatch[1]];
      const secretMatch = reference.match(SECRET_REFERENCE);
      if (!secretMatch) throw new Error("Secret reference is not supported.");
      if (!options.safeStorage.isEncryptionAvailable()) {
        throw new Error("Secure secret storage is unavailable.");
      }
      const payload = (await loadSecrets(options.filePath)).encrypted[secretMatch[1]];
      if (!payload) return undefined;
      try { return options.safeStorage.decryptString(Buffer.from(payload, "base64")); }
      catch { throw new Error("Encrypted secret could not be decrypted."); }
    },

    delete(reference) {
      return enqueue(async () => {
        if (ENV_REFERENCE.test(reference)) return;
        const match = reference.match(SECRET_REFERENCE);
        if (!match) throw new Error("Secret reference is not supported.");
        const stored = await loadSecrets(options.filePath);
        if (!Object.prototype.hasOwnProperty.call(stored.encrypted, match[1])) return;
        delete stored.encrypted[match[1]];
        await atomicWriteSecrets(options.filePath, stored);
      });
    }
  };
}
