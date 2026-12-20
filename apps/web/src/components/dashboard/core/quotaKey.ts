import * as Schema from "effect/Schema";

// The quota pseudonym key never leaves this browser profile: WebCrypto creates it
// non-extractable and IndexedDB stores the CryptoKey itself, never its bytes.
export const QUOTA_PSEUDONYM_VERSION = "t3-quota-v2";
const STORE = "keys";

export class QuotaKeyUnavailable extends Schema.TaggedError<QuotaKeyUnavailable>()(
  "QuotaKeyUnavailable",
  { cause: Schema.optional(Schema.Defect()) },
) {}

export function isQuotaKey(value: unknown): value is CryptoKey {
  if (typeof CryptoKey === "undefined" || !(value instanceof CryptoKey)) return false;
  const { algorithm } = value;
  return (
    value.type === "secret" &&
    !value.extractable &&
    algorithm.name === "HMAC" &&
    "hash" in algorithm &&
    typeof algorithm.hash === "object" &&
    algorithm.hash !== null &&
    "name" in algorithm.hash &&
    algorithm.hash.name === "SHA-256" &&
    "length" in algorithm &&
    algorithm.length === 256 &&
    value.usages.includes("sign")
  );
}

function open(factory: IDBFactory, name: string) {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Quota key storage blocked"));
  });
}

// One readwrite transaction decides between a valid stored key and the new
// one, so concurrent windows of the same profile agree on a single key.
function keep(database: IDBDatabase, candidate: CryptoKey) {
  return new Promise<CryptoKey>((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    let chosen = candidate;
    const read = store.get(QUOTA_PSEUDONYM_VERSION);
    read.onsuccess = () => {
      if (isQuotaKey(read.result)) chosen = read.result;
      else store.put(candidate, QUOTA_PSEUDONYM_VERSION);
    };
    transaction.oncomplete = () => resolve(chosen);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error ?? new Error("Quota key write aborted"));
  });
}

/**
 * Loads this profile's pseudonym key, creating it on first use. A stored value
 * that is not a usable key is replaced, which rotates the pseudonyms. Storage
 * failures reject: callers must not publish without the key.
 */
export async function loadQuotaKey(
  factory: IDBFactory | null = globalThis.indexedDB ?? null,
  name = "t3code:core-quota",
): Promise<CryptoKey> {
  try {
    if (!factory || !globalThis.crypto?.subtle) throw new Error("Unsupported platform");
    const candidate = await crypto.subtle.generateKey(
      { name: "HMAC", hash: "SHA-256", length: 256 },
      false,
      ["sign"],
    );
    const database = await open(factory, name);
    try {
      const key = await keep(database, candidate);
      if (!isQuotaKey(key)) throw new Error("Unusable quota key");
      return key;
    } finally {
      database.close();
    }
  } catch (cause) {
    throw new QuotaKeyUnavailable({ cause });
  }
}
