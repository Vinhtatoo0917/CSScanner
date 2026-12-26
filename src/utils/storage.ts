import type { ScanSession, ScannedPage } from '../types'
import { formatDefaultDocName } from './pdfExporter'

const DB_NAME = 'csscanner-web-db'
const STORE_NAME = 'session'
const SESSIONS_KEY = 'sessions_v2'
const LEGACY_PAGES_KEY = 'pages'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const req = tx.objectStore(STORE_NAME).get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => resolve(undefined)
  })
}

function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/**
 * Loads all local scan sessions from IndexedDB.
 * Automatically migrates legacy single-session pages from older versions.
 */
export async function loadSavedSessions(): Promise<ScanSession[]> {
  try {
    const db = await openDb()
    const saved = await idbGet<ScanSession[]>(db, SESSIONS_KEY)
    if (Array.isArray(saved)) {
      return saved
    }

    // One-time migration from legacy single-session pages
    const legacyPages = await idbGet<ScannedPage[]>(db, LEGACY_PAGES_KEY)
    if (Array.isArray(legacyPages) && legacyPages.length > 0) {
      const now = Date.now()
      const migrated: ScanSession[] = [
        {
          id: crypto.randomUUID(),
          name: formatDefaultDocName(),
          category: 'khac',
          pageSize: 'a4',
          pages: legacyPages,
          createdAt: now,
          updatedAt: now,
        },
      ]
      await idbPut(db, SESSIONS_KEY, migrated)
      return migrated
    }

    return []
  } catch {
    return []
  }
}

export async function saveSessions(sessions: ScanSession[]): Promise<void> {
  try {
    const db = await openDb()
    await idbPut(db, SESSIONS_KEY, sessions)
  } catch {
    // Ignore storage quota errors silently
  }
}
