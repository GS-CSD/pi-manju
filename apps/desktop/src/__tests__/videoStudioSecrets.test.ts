import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createElectronSecretStore,
  createFileSecretStore,
  ensureFileSecretKey,
  createMemorySecretStore,
  createWindowsSecretStore
} from "../videoStudioSecrets";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory =>
    rm(directory, { recursive: true, force: true })
  ));
});

describe("video studio secret stores", () => {
  it("creates a stable restricted master key for the local preview", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "jarvis-secret-key-"));
    temporaryDirectories.push(directory);
    const keyPath = path.join(directory, "master.key");
    ensureFileSecretKey(keyPath);
    const first = await readFile(keyPath, "utf8");
    ensureFileSecretKey(keyPath);
    expect(await readFile(keyPath, "utf8")).toBe(first);
    expect(first.trim()).toMatch(/^[a-f0-9]{64}$/);
  });

  it("encrypts local-container credentials and decrypts them after a fresh store instance", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "jarvis-file-secrets-"));
    try {
      const keyPath = path.join(directory, "master.key");
      const filePath = path.join(directory, "credentials.json");
      await writeFile(keyPath, "ab".repeat(32), { mode: 0o600 });
      const reference = await createFileSecretStore(filePath, keyPath).set("provider-private-value", "relay");
      const saved = await readFile(filePath, "utf8");
      expect(saved).not.toContain("provider-private-value");
      expect(await createFileSecretStore(filePath, keyPath).get(reference)).toBe("provider-private-value");
      const otherKey = path.join(directory, "other.key");
      await writeFile(otherKey, "cd".repeat(32), { mode: 0o600 });
      await expect(createFileSecretStore(filePath, otherKey).get(reference)).rejects.toThrow("could not be decrypted");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it.skipIf(process.platform !== "win32")("persists DPAPI ciphertext and reads it after store recreation", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "jarvis-dpapi-test-"));
    temporaryDirectories.push(directory);
    const file = path.join(directory, "credentials.json");
    const secret = "test-only-not-a-real-api-key";
    const reference = await createWindowsSecretStore(file).set(secret, "test");
    expect(await readFile(file, "utf8")).not.toContain(secret);
    expect(await createWindowsSecretStore(file).get(reference)).toBe(secret);
    await createWindowsSecretStore(file).delete(reference);
    expect(await createWindowsSecretStore(file).get(reference)).toBeUndefined();
  }, 30_000);
  it("keeps memory secrets behind opaque references", async () => {
    const secrets = createMemorySecretStore({ createId: () => "provider_relay" });

    const reference = await secrets.set("sk-sensitive");

    expect(reference).toBe("secret:provider_relay");
    expect(await secrets.get(reference)).toBe("sk-sensitive");
    await secrets.delete(reference);
    expect(await secrets.get(reference)).toBeUndefined();
  });

  it("persists only encrypted values and resolves environment references", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "jarvis-video-secrets-"));
    temporaryDirectories.push(directory);
    const filePath = path.join(directory, "secrets.json");
    const safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(`encrypted:${value}`, "utf8"),
      decryptString: (value: Buffer) => value.toString("utf8").replace(/^encrypted:/, "")
    };
    const secrets = createElectronSecretStore({
      safeStorage,
      filePath,
      env: { RELAY_API_KEY: "env-sensitive" },
      createId: () => "provider_relay"
    });

    const reference = await secrets.set("sk-sensitive");
    const stored = await readFile(filePath, "utf8");

    expect(reference).toBe("secret:provider_relay");
    expect(stored).not.toContain("sk-sensitive");
    expect(stored).toContain(Buffer.from("encrypted:sk-sensitive").toString("base64"));
    expect(await secrets.get(reference)).toBe("sk-sensitive");
    expect(await secrets.get("env:RELAY_API_KEY")).toBe("env-sensitive");
  });

  it("rejects persistent raw secrets when encryption is unavailable", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "jarvis-video-secrets-"));
    temporaryDirectories.push(directory);
    const secrets = createElectronSecretStore({
      safeStorage: {
        isEncryptionAvailable: () => false,
        encryptString: value => Buffer.from(value),
        decryptString: value => value.toString("utf8")
      },
      filePath: path.join(directory, "secrets.json"),
      env: {}
    });

    await expect(secrets.set("sk-sensitive"))
      .rejects.toThrow("Secure secret storage is unavailable");
  });

  it("rejects prototype-shaped secret identifiers", async () => {
    const secrets = createMemorySecretStore();

    await expect(secrets.set("sk-sensitive", "__proto__"))
      .rejects.toThrow("Secret identifier is not safe");
  });
});
