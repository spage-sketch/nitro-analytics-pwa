'use strict';
const LAST_ANALYSIS_KEY = 'nitro_last_enriched_data';
// PWA: OFFLINE POHRANA (IndexedDB s migracijom iz LocalStorage-a)
const STORAGE_DB_NAME = 'nitro-anime-analytics';
const STORAGE_DB_VERSION = 1;
const STORAGE_STORE_NAME = 'key-value';
const ANALYSIS_FALLBACK_KEY = LAST_ANALYSIS_KEY + '_idb_fallback';
let storageDbPromise = null;

function openStorageDb(){
  if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB nije dostupan.'));
  if (!storageDbPromise) {
    storageDbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(STORAGE_DB_NAME, STORAGE_DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORAGE_STORE_NAME)) request.result.createObjectStore(STORAGE_STORE_NAME);
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => reject(request.error || new Error('Ne mogu otvoriti IndexedDB.'));
      request.onblocked = () => reject(new Error('IndexedDB je blokiran drugim prozorom aplikacije.'));
    }).catch(error => {
      storageDbPromise = null;
      throw error;
    });
  }
  return storageDbPromise;
}

async function readStoredValue(key){
  const db = await openStorageDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORAGE_STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORAGE_STORE_NAME).get(key);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error || new Error('Ne mogu pročitati IndexedDB zapis.'));
    transaction.onabort = () => reject(transaction.error || new Error('Čitanje iz IndexedDB-a je prekinuto.'));
  });
}

async function writeStoredValue(key, value){
  const db = await openStorageDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORAGE_STORE_NAME, 'readwrite');
    transaction.objectStore(STORAGE_STORE_NAME).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Ne mogu spremiti IndexedDB zapis.'));
    transaction.onabort = () => reject(transaction.error || new Error('Spremanje u IndexedDB je prekinuto.'));
  });
}

function normalizeStoredAnalysis(value){
  if (Array.isArray(value)) return value.length ? {data:value, savedAt:0} : null;
  if (!value || typeof value !== 'object' || !Array.isArray(value.data) || !value.data.length) return null;
  return {data:value.data, savedAt:Number(value.savedAt) || 0};
}

function readLocalAnalysis(key){
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const normalized = normalizeStoredAnalysis(JSON.parse(raw));
    if (!normalized) localStorage.removeItem(key);
    return normalized;
  } catch (error) {
    console.warn('PWA: Ne mogu pročitati lokalnu sigurnosnu kopiju:', error);
    try { localStorage.removeItem(key); } catch (_) {}
    return null;
  }
}

function removeLocalAnalysis(key){
  try { localStorage.removeItem(key); } catch (_) {}
}

async function saveAnalysis(data){
  const record = {version:1, savedAt:Date.now(), data};
  try {
    await writeStoredValue(LAST_ANALYSIS_KEY, record);
    removeLocalAnalysis(ANALYSIS_FALLBACK_KEY);
    removeLocalAnalysis(LAST_ANALYSIS_KEY);
    console.log('PWA: Analiza spremljena u IndexedDB za offline rad.');
    return true;
  } catch (error) {
    console.error('PWA: IndexedDB spremanje nije uspjelo; pokušavam lokalnu sigurnosnu kopiju:', error);
    try {
      localStorage.setItem(ANALYSIS_FALLBACK_KEY, JSON.stringify(record));
      return true;
    } catch (fallbackError) {
      console.error('PWA: Ni lokalna sigurnosna kopija nije spremljena:', fallbackError);
      return false;
    }
  }
}

async function loadAnalysis(){
  let indexedRecord = null;
  try {
    indexedRecord = normalizeStoredAnalysis(await readStoredValue(LAST_ANALYSIS_KEY));
  } catch (error) {
    console.warn('PWA: Ne mogu učitati IndexedDB analizu:', error);
  }

  const fallbackRecord = readLocalAnalysis(ANALYSIS_FALLBACK_KEY);
  const legacyRecord = readLocalAnalysis(LAST_ANALYSIS_KEY);
  const localRecord = fallbackRecord && (!legacyRecord || fallbackRecord.savedAt >= legacyRecord.savedAt)
    ? fallbackRecord
    : legacyRecord;
  const localKey = localRecord === fallbackRecord ? ANALYSIS_FALLBACK_KEY : LAST_ANALYSIS_KEY;
  const selected = localRecord && (!indexedRecord || localRecord.savedAt > indexedRecord.savedAt)
    ? localRecord
    : indexedRecord;

  if (!selected) return null;
  if (selected === localRecord) {
    try {
      await writeStoredValue(LAST_ANALYSIS_KEY, {version:1, ...selected});
      removeLocalAnalysis(localKey);
    } catch (error) {
      console.warn('PWA: Analiza je učitana iz lokalne sigurnosne kopije; migracija će se pokušati ponovno:', error);
    }
  } else {
    removeLocalAnalysis(ANALYSIS_FALLBACK_KEY);
    removeLocalAnalysis(LAST_ANALYSIS_KEY);
  }
  return selected.data;
}
