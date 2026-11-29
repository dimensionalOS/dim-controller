// Hardware files (core/hardwareFiles.ts) kept in IndexedDB across reloads, by the sha256 their USD declares (a changed file is a new hash, so nothing
// is ever stale); without IndexedDB nothing is kept and everything is asked for
import { meshLog } from "./meshCache.ts"

const DB_NAME = "dim-controller-hardware-files"
/** sha256 → the file's bytes */
const FILES = "files"

let database: Promise<IDBDatabase | null> | null = null

/** forgets the open database, as a reload does (tests) */
export function resetHardwareCache() {
    database = null
}

function openCache(): Promise<IDBDatabase | null> {
    database ??= new Promise((resolve) => {
        try {
            const request = indexedDB.open(DB_NAME, 1)
            request.onupgradeneeded = () => {
                request.result.createObjectStore(FILES)
            }
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => {
                meshLog("no hardware cache: can't open IndexedDB:", request.error)
                resolve(null)
            }
            request.onblocked = () => resolve(null)
        } catch (error) {
            meshLog("no hardware cache: IndexedDB unavailable:", error)
            resolve(null)
        }
    })
    return database
}

async function read<T>(store: string, key: string): Promise<T | null> {
    const db = await openCache()
    return new Promise((resolve) => {
        try {
            const request = db!.transaction(store, "readonly").objectStore(store).get(key)
            request.onsuccess = () => resolve((request.result as T | undefined) ?? null)
            request.onerror = () => resolve(null)
        } catch {
            resolve(null)
        }
    })
}

async function write(store: string, key: string, value: unknown): Promise<void> {
    const db = await openCache()
    return new Promise((resolve) => {
        try {
            const transaction = db!.transaction(store, "readwrite")
            transaction.objectStore(store).put(value, key)
            transaction.oncomplete = () => resolve()
            transaction.onabort = () => {
                meshLog(`storing ${key} failed:`, transaction.error)
                resolve()
            }
        } catch {
            resolve()
        }
    })
}

/** the cached bytes with this sha256, or null */
export async function cachedBytes(sha256: string): Promise<Uint8Array | null> {
    const bytes = await read<Uint8Array>(FILES, sha256)
    return bytes instanceof Uint8Array ? bytes : null
}

export const storeBytes = (sha256: string, bytes: Uint8Array) => write(FILES, sha256, bytes)
