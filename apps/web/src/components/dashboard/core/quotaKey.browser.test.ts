import { describe, expect, it } from "vite-plus/test";
import { randomUUID } from "../../../lib/utils";
import { QUOTA_PSEUDONYM_VERSION, QuotaKeyUnavailable, isQuotaKey, loadQuotaKey } from "./quotaKey";

function storage() {
  const name = "t3code:core-quota-test:" + randomUUID();
  return {
    name,
    async [Symbol.asyncDispose]() {
      await request(() => indexedDB.deleteDatabase(name));
    },
  };
}

function request<T>(open: () => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const pending = open();
    pending.onsuccess = () => resolve(pending.result);
    pending.onerror = () => reject(pending.error);
  });
}

async function writeRaw(name: string, value: unknown) {
  const database = await request(() => {
    const opening = indexedDB.open(name, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("keys");
    return opening;
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("keys", "readwrite");
      transaction.objectStore("keys").put(value, QUOTA_PSEUDONYM_VERSION);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

async function sign(key: CryptoKey) {
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("synthetic"));
  return Array.from(new Uint8Array(mac)).join(",");
}

describe("quota pseudonym key", () => {
  it("creates a non-extractable HMAC key and keeps it across restarts", async () => {
    await using store = storage();
    const first = await loadQuotaKey(indexedDB, store.name);
    const restarted = await loadQuotaKey(indexedDB, store.name);
    expect(isQuotaKey(first)).toBe(true);
    expect(first.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("raw", first)).rejects.toThrow();
    expect(await sign(restarted)).toBe(await sign(first));
  });

  it("agrees on one key when windows load it at the same time", async () => {
    await using store = storage();
    const keys = await Promise.all([1, 2, 3].map(() => loadQuotaKey(indexedDB, store.name)));
    const macs = await Promise.all(keys.map(sign));
    expect(new Set(macs).size).toBe(1);
  });

  it("isolates installations", async () => {
    await using first = storage();
    await using second = storage();
    const one = await loadQuotaKey(indexedDB, first.name);
    const two = await loadQuotaKey(indexedDB, second.name);
    expect(await sign(one)).not.toBe(await sign(two));
  });

  it("replaces damaged or exportable stored keys with a fresh secret", async () => {
    const exportable = await crypto.subtle.generateKey(
      { name: "HMAC", hash: "SHA-256", length: 256 },
      true,
      ["sign"],
    );
    for (const damaged of ["not-a-key", { raw: "0011" }, exportable]) {
      await using store = storage();
      await writeRaw(store.name, damaged);
      const key = await loadQuotaKey(indexedDB, store.name);
      expect(isQuotaKey(key)).toBe(true);
      expect(await sign(await loadQuotaKey(indexedDB, store.name))).toBe(await sign(key));
      if (damaged === exportable) expect(await sign(key)).not.toBe(await sign(exportable));
    }
  });

  it("fails closed when key storage is missing or broken", async () => {
    await expect(loadQuotaKey(null, "t3code:core-quota-test:absent")).rejects.toBeInstanceOf(
      QuotaKeyUnavailable,
    );
    const broken = {
      open: () => {
        throw new DOMException("Synthetic failure", "UnknownError");
      },
    } as unknown as IDBFactory;
    await expect(loadQuotaKey(broken, "t3code:core-quota-test:broken")).rejects.toBeInstanceOf(
      QuotaKeyUnavailable,
    );
  });
});
