import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Mic,
  Video,
  ShieldCheck,
  Database,
  Download,
  Settings,
  Plus,
  FolderOpen,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Play,
  Square,
  RotateCcw,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Camera,
  SwitchCamera,
  Volume2,
  FileText,
  Info,
  Sun,
  Moon,
  Smartphone,
  HardDrive,
  Flag,
  Check,
  HelpCircle,
  Lock
} from 'lucide-react';

// ============================================================================
// 1. TYPES & INTERFACES
// ============================================================================

const APP_VERSION = '1.0.0-research';
const DB_NAME = 'UroFlowCollectDB';
const DB_VERSION = 1;
const STORE_SESSIONS = 'sessions';
const STORE_BLOBS = 'blobs';

type Screen =
  | 'home'
  | 'consent'
  | 'setup'
  | 'guide'
  | 'calibration'
  | 'record'
  | 'review'
  | 'sessions'
  | 'export'
  | 'settings';

export interface SessionSetupMetadata {
  participantCode: string;
  sex: 'M' | 'F';
  posture: 'Debout' | 'Assis';
  ageRange: string;
  phoneModel: string;
  distanceCm: string;
  heightCm: string;
  orientation: 'Portrait' | 'Paysage';
  toiletType: 'Cuvette céramique' | 'Bassin plastique' | 'Entonnoir débitmètre' | 'Autre';
  waterLevel: string;
  doorStatus: 'Fermée' | 'Ouverte';
  fanNoise: 'Désactivé' | 'Activé';
  referenceDevice: string;
}

export interface SyncMarker {
  perfNowMs: number;
  isoTimestamp: string;
  epochMs: number;
}

export interface MictionMarker {
  type: 'start' | 'end';
  relativeSec: number;
  perfNowMs: number;
  isoTimestamp: string;
}

export interface ReferenceResults {
  qmax: string;
  qavg: string;
  voidedVolume: string;
  voidingTime: string;
  flowTime: string;
  notes: string;
  attachmentFileName?: string;
}

export interface VoidSessionRecord {
  id: string;
  createdAtIso: string;
  createdAtEpoch: number;
  ethicsApprovalNumber: string;
  consentObtained: boolean;
  setup: SessionSetupMetadata;
  calibration: {
    durationSec: number;
    avgDbSplApprox: number;
    peakDbSplApprox: number;
    avgDbfs: number;
    status: 'green' | 'orange' | 'red';
    timestampIso: string;
  };
  recording: {
    durationSec: number;
    sampleRate: number;
    audioChannels: number;
    audioBitDepth: number;
    videoMimeType: string;
    cameraFacingMode: 'environment' | 'user';
    actualVideoWidth?: number;
    actualVideoHeight?: number;
    actualFrameRate?: number;
    audioStartTimestamp: SyncMarker;
    videoStartTimestamp: SyncMarker;
    syncStartMarker: SyncMarker;
    syncStopMarker: SyncMarker;
    mictionMarkers: MictionMarker[];
  };
  referenceResults: ReferenceResults;
  deviceInfo: {
    userAgent: string;
    platform: string;
    language: string;
    appVersion: string;
  };
  status: 'Complet' | 'En attente réf.';
  audioSizeBytes: number;
  videoSizeBytes: number;
}

export interface VoidBlobs {
  id: string;
  audioWavBlob: Blob;
  videoBlob: Blob;
  referenceAttachmentBlob?: Blob;
  referenceAttachmentName?: string;
}

// ============================================================================
// 2. INDEXEDDB STORAGE LAYER (100% LOCAL, ZERO NETWORK)
// ============================================================================

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveSessionToDB(
  record: VoidSessionRecord,
  blobs: VoidBlobs
): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_SESSIONS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(record);
    tx.objectStore(STORE_BLOBS).put(blobs);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function updateSessionMetadataInDB(
  record: VoidSessionRecord,
  attachmentBlob?: Blob,
  attachmentName?: string
): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_SESSIONS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(record);
    if (attachmentBlob && attachmentName) {
      const blobStore = tx.objectStore(STORE_BLOBS);
      const getReq = blobStore.get(record.id);
      getReq.onsuccess = () => {
        const existing = getReq.result as VoidBlobs | undefined;
        if (existing) {
          existing.referenceAttachmentBlob = attachmentBlob;
          existing.referenceAttachmentName = attachmentName;
          blobStore.put(existing);
        }
      };
    }
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function getAllSessionsFromDB(): Promise<VoidSessionRecord[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const req = tx.objectStore(STORE_SESSIONS).getAll();
    req.onsuccess = () => {
      db.close();
      const list = (req.result as VoidSessionRecord[]) || [];
      list.sort((a, b) => b.createdAtEpoch - a.createdAtEpoch);
      resolve(list);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

async function getBlobsByIdFromDB(id: string): Promise<VoidBlobs | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_BLOBS).get(id);
    req.onsuccess = () => {
      db.close();
      resolve(req.result as VoidBlobs | undefined);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

async function deleteSessionFromDB(id: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_SESSIONS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(id);
    tx.objectStore(STORE_BLOBS).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function clearAllDataFromDB(): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_SESSIONS, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_SESSIONS).clear();
    tx.objectStore(STORE_BLOBS).clear();
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

// ============================================================================
// 3. RAW PCM AUDIO RESAMPLER, WAV ENCODER & SYNC BEEP GENERATOR
// ============================================================================

function resampleLinear(
  input: Float32Array,
  fromSampleRate: number,
  toSampleRate: number
): Float32Array {
  if (fromSampleRate === toSampleRate) {
    return input;
  }
  const ratio = fromSampleRate / toSampleRate;
  const newLength = Math.round(input.length / ratio);
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const srcIndex = i * ratio;
    const idx0 = Math.floor(srcIndex);
    const idx1 = Math.min(idx0 + 1, input.length - 1);
    const frac = srcIndex - idx0;
    result[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
  }
  return result;
}

function encodeWavPcm16Mono(samples: Float32Array, sampleRate: number): Blob {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function playSyncBeep(audioCtx: AudioContext, freqHz = 1000, durationSec = 0.16) {
  try {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqHz, audioCtx.currentTime);
    gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.45, audioCtx.currentTime + 0.01);
    gain.gain.setValueAtTime(0.45, audioCtx.currentTime + durationSec - 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + durationSec);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + durationSec + 0.01);
  } catch {
    // Ignore audio output errors if device is muted
  }
}

// ============================================================================
// 4. SELF-CONTAINED OFFLINE ZIP ARCHIVE BUILDER (NO EXTERNAL DEPENDENCIES)
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipEntryInput {
  path: string;
  data: Uint8Array;
  date?: Date;
}

function dateToDos(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  return { dosTime, dosDate };
}

function createZipBlob(entries: ZipEntryInput[]): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const fileNameBytes = encoder.encode(entry.path);
    const data = entry.data;
    const crc = computeCrc32(data);
    const { dosTime, dosDate } = dateToDos(entry.date || new Date());

    // Local File Header (30 bytes + filename)
    const localHeader = new ArrayBuffer(30 + fileNameBytes.length);
    const lView = new DataView(localHeader);
    lView.setUint32(0, 0x04034b50, true); // Local file header signature
    lView.setUint16(4, 20, true); // Version needed
    lView.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lView.setUint16(8, 0, true); // Compression method: 0 = STORE
    lView.setUint16(10, dosTime, true);
    lView.setUint16(12, dosDate, true);
    lView.setUint32(14, crc, true);
    lView.setUint32(18, data.length, true); // Compressed size
    lView.setUint32(22, data.length, true); // Uncompressed size
    lView.setUint16(26, fileNameBytes.length, true);
    lView.setUint16(28, 0, true); // Extra field length
    new Uint8Array(localHeader, 30).set(fileNameBytes);

    localParts.push(new Uint8Array(localHeader), data);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = new ArrayBuffer(46 + fileNameBytes.length);
    const cView = new DataView(centralHeader);
    cView.setUint32(0, 0x02014b50, true); // Central directory signature
    cView.setUint16(4, 20, true); // Version made by
    cView.setUint16(6, 20, true); // Version needed
    cView.setUint16(8, 0x0800, true); // UTF-8 flag
    cView.setUint16(10, 0, true); // STORE
    cView.setUint16(12, dosTime, true);
    cView.setUint16(14, dosDate, true);
    cView.setUint32(16, crc, true);
    cView.setUint32(20, data.length, true);
    cView.setUint32(24, data.length, true);
    cView.setUint16(28, fileNameBytes.length, true);
    cView.setUint16(30, 0, true);
    cView.setUint16(32, 0, true);
    cView.setUint16(34, 0, true);
    cView.setUint16(36, 0, true);
    cView.setUint32(38, 0, true);
    cView.setUint32(42, offset, true); // Relative offset of local header
    new Uint8Array(centralHeader, 46).set(fileNameBytes);

    centralParts.push(new Uint8Array(centralHeader));
    offset += 30 + fileNameBytes.length + data.length;
  }

  const centralDirSize = centralParts.reduce((acc, p) => acc + p.length, 0);

  // End of Central Directory Record (22 bytes)
  const eocd = new ArrayBuffer(22);
  const eView = new DataView(eocd);
  eView.setUint32(0, 0x06054b50, true);
  eView.setUint16(4, 0, true);
  eView.setUint16(6, 0, true);
  eView.setUint16(8, entries.length, true);
  eView.setUint16(10, entries.length, true);
  eView.setUint32(12, centralDirSize, true);
  eView.setUint32(16, offset, true);
  eView.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, new Uint8Array(eocd)], {
    type: 'application/zip',
  });
}

// ============================================================================
// 5. CSV & README GENERATORS
// ============================================================================

function escapeCsvCell(val: string | number | boolean | undefined | null): string {
  if (val === undefined || val === null) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildMasterSessionsCsv(sessions: VoidSessionRecord[]): string {
  const headers = [
    'session_id',
    'date_heure_iso',
    'code_participant',
    'n_approbation_ethique',
    'consentement_obtenu',
    'sexe',
    'posture',
    'tranche_age',
    'modele_telephone',
    'distance_eau_cm',
    'hauteur_telephone_cm',
    'orientation',
    'type_cuvette',
    'niveau_eau',
    'porte_sdb',
    'bruit_ventilation_eau',
    'appareil_reference',
    'bruit_ambiant_moy_db',
    'bruit_ambiant_pic_db',
    'statut_calibration',
    'duree_enregistrement_s',
    'freq_echantillonnage_hz',
    'format_video',
    'sync_start_perf_ms',
    'sync_start_iso',
    'sync_stop_perf_ms',
    'sync_stop_iso',
    'marqueur_debut_miction_s',
    'marqueur_fin_miction_s',
    'qmax_ml_s',
    'qavg_ml_s',
    'volume_urine_ml',
    'temps_mictionnel_s',
    'temps_ecoulement_s',
    'fichier_reference_joint',
    'notes',
    'statut',
  ];

  const rows = sessions.map((s) => {
    const mStart = s.recording.mictionMarkers.find((m) => m.type === 'start');
    const mEnd = [...s.recording.mictionMarkers]
      .reverse()
      .find((m) => m.type === 'end');

    return [
      s.id,
      s.createdAtIso,
      s.setup.participantCode,
      s.ethicsApprovalNumber,
      s.consentObtained ? 'OUI' : 'NON',
      s.setup.sex,
      s.setup.posture,
      s.setup.ageRange,
      s.setup.phoneModel,
      s.setup.distanceCm,
      s.setup.heightCm,
      s.setup.orientation,
      s.setup.toiletType,
      s.setup.waterLevel,
      s.setup.doorStatus,
      s.setup.fanNoise,
      s.setup.referenceDevice,
      s.calibration.avgDbSplApprox.toFixed(1),
      s.calibration.peakDbSplApprox.toFixed(1),
      s.calibration.status,
      s.recording.durationSec.toFixed(2),
      s.recording.sampleRate,
      s.recording.videoMimeType,
      s.recording.syncStartMarker.perfNowMs.toFixed(3),
      s.recording.syncStartMarker.isoTimestamp,
      s.recording.syncStopMarker.perfNowMs.toFixed(3),
      s.recording.syncStopMarker.isoTimestamp,
      mStart ? mStart.relativeSec.toFixed(3) : '',
      mEnd ? mEnd.relativeSec.toFixed(3) : '',
      s.referenceResults.qmax,
      s.referenceResults.qavg,
      s.referenceResults.voidedVolume,
      s.referenceResults.voidingTime,
      s.referenceResults.flowTime,
      s.referenceResults.attachmentFileName || '',
      s.referenceResults.notes,
      s.status,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}

function buildSingleVoidReferenceCsv(s: VoidSessionRecord): string {
  const headers = [
    'session_id',
    'participant_code',
    'date_iso',
    'reference_device',
    'qmax_ml_s',
    'qavg_ml_s',
    'voided_volume_ml',
    'voiding_time_s',
    'flow_time_s',
    'notes',
  ];
  const values = [
    s.id,
    s.setup.participantCode,
    s.createdAtIso,
    s.setup.referenceDevice,
    s.referenceResults.qmax,
    s.referenceResults.qavg,
    s.referenceResults.voidedVolume,
    s.referenceResults.voidingTime,
    s.referenceResults.flowTime,
    s.referenceResults.notes,
  ].map(escapeCsvCell);

  return '\uFEFF' + headers.join(',') + '\n' + values.join(',') + '\n';
}

const FRENCH_README_TEXT = `# UroFlow Collect — Guide d'installation et d'utilisation (Étude Clinique)

## 1. Présentation et Confidentialité
**UroFlow Collect** est un outil de collecte de données de recherche permettant d'enregistrer de manière synchronisée le signal acoustique brut (\`audio.wav\`, PCM 16-bit mono 44,1 kHz sans traitement) et la vidéo (\`video.webm\` / \`video.mp4\`) d'une miction, associés aux paramètres de débitmétrie de référence.

- **100 % Hors-ligne & Local** : Aucune donnée audio, vidéo ou métadonnée n'est transmise vers un serveur, un cloud ou une API externe. Toutes les données restent stockées localement dans la base IndexedDB du navigateur du smartphone.
- **Pseudonymisation** : Utilisez uniquement un code participant (ex. \`P001\`). Ne saisissez jamais de nom, prénom ou date de naissance.

---

## 2. Installation sur un smartphone Android (Chrome)
Pour utiliser l'application en mode plein écran et hors-ligne dans les toilettes :

1. Ouvrez **Google Chrome** sur le smartphone Android et accédez à l'adresse **HTTPS** de l'application (ou \`localhost\`).
2. Appuyez sur le menu **⋮** (trois points verticaux en haut à droite de Chrome).
3. Sélectionnez **« Ajouter à l'écran d'accueil »** ou **« Installer l'application »**.
4. Confirmez en appuyant sur **« Installer »**.
5. L'icône **UroFlow Collect** apparaît sur l'écran d'accueil et fonctionne sans connexion Internet.

---

## 3. Protocole d'acquisition en salle d'examen
1. **Consentement** : Vérifiez le consentement éclairé écrit et saisissez le N° d'approbation éthique.
2. **Installation du téléphone** : Placez le smartphone sur un support stable ou sur le réservoir des toilettes.
3. **Cadrage strict (Protection de la vie privée)** : Orientez la caméra arrière **uniquement vers la cuvette / la surface de l'eau et la zone d'impact du jet**. Le visage et les organes génitaux ne doivent **jamais** apparaître dans le cadre.
4. **Calibration du bruit ambiant (10 s)** : Demandez le silence pendant 10 secondes pour mesurer le niveau sonore de fond (objectif : voyant vert < 45 dB).
5. **Enregistrement & Synchronisation** :
   - Appuyez sur **Démarrer** : l'application émet un bip sonore et un flash blanc plein écran de 200 ms (\`syncStartMarker\`) permettant d'aligner précisément les pistes audio et vidéo lors de l'analyse.
   - Appuyez sur **Marqueur début de miction** dès le début du jet, puis **Marqueur fin** à l'arrêt.
   - Appuyez sur **Arrêter** (un second marqueur de synchronisation \`syncStopMarker\` est généré).
6. **Saisie de référence** : Renseignez Qmax, Qavg, Volume uriné, Temps mictionnel, Temps d'écoulement et importez le fichier CSV de l'appareil de référence (Laborie, Minze, CubeFlow...).

---

## 4. Exportation et transfert des données vers un ordinateur
1. Depuis l'écran d'accueil, ouvrez **« Exporter »**.
2. Choisissez d'exporter **toutes les sessions** ou une session individuelle au format **.ZIP**.
3. Le fichier ZIP téléchargé dans le dossier *Téléchargements* du téléphone contient :
   - \`sessions.csv\` : tableau récapitulatif global de toutes les mictions.
   - Un dossier par miction (\`P001_YYYY-MM-DD_HHMMSS/\`) contenant :
     - \`audio.wav\` (PCM 16-bit, mono, 44 100 Hz brut, sans réduction de bruit ni AGC)
     - \`video.webm\` (ou \`.mp4\`)
     - \`metadata.json\` (horodatages haute précision \`performance.now()\`, marqueurs de synchro, calibration dB, configuration)
     - \`reference_results.csv\` et le fichier CSV brut de l'appareil de référence s'il a été joint.
4. **Transfert sécurisé** : Branchez le smartphone par câble USB-C à l'ordinateur de recherche (mode *Transfert de fichiers / MTP*) et copiez le fichier \`.zip\` sur le disque chiffré de l'étude, puis supprimez les données du téléphone via **Paramètres > Supprimer toutes les données**.
`;

// ============================================================================
// 6. INLINE PWA MANIFEST & SERVICE WORKER REGISTRATION (ZERO EXTERNAL FILES)
// ============================================================================

function setupInlinePwa() {
  try {
    // Generate inline SVG icon data URI
    const svgIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#0f766e"/><path d="M256 96c-64 88-120 152-120 220a120 120 0 00240 0c0-68-56-132-120-220z" fill="#ffffff"/><path d="M188 320c22-24 44 24 68 0s46 24 68 0" stroke="#0f766e" stroke-width="18" fill="none" stroke-linecap="round"/></svg>`;
    const iconDataUrl = `data:image/svg+xml;base64,${btoa(svgIcon)}`;

    const manifest = {
      name: 'UroFlow Collect — Recherche Clinique',
      short_name: 'UroFlow Collect',
      description:
        'Application locale de collecte audio/vidéo synchronisée pour étude sur la débitmétrie acoustique.',
      start_url: '.',
      display: 'standalone',
      background_color: '#0f172a',
      theme_color: '#0f766e',
      orientation: 'portrait',
      icons: [
        {
          src: iconDataUrl,
          sizes: '192x192',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        },
        {
          src: iconDataUrl,
          sizes: '512x512',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        },
      ],
    };

    const manifestBlob = new Blob([JSON.stringify(manifest)], {
      type: 'application/manifest+json',
    });
    const manifestUrl = URL.createObjectURL(manifestBlob);
    let link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'manifest';
      document.head.appendChild(link);
    }
    link.href = manifestUrl;

    // Register inline Service Worker for offline shell caching when served over HTTPS/localhost
    if ('serviceWorker' in navigator && window.isSecureContext) {
      const swCode = `
        const CACHE_NAME = 'uroflow-collect-v1';
        self.addEventListener('install', (e) => {
          self.skipWaiting();
          e.waitUntil(
            caches.open(CACHE_NAME).then((cache) => {
              return cache.addAll(['./']).catch(() => {});
            })
          );
        });
        self.addEventListener('activate', (e) => {
          e.waitUntil(self.clients.claim());
        });
        self.addEventListener('fetch', (e) => {
          if (e.request.method !== 'GET') return;
          e.respondWith(
            caches.match(e.request).then((cached) => {
              return cached || fetch(e.request).then((resp) => {
                const clone = resp.clone();
                caches.open(CACHE_NAME).then((c) => c.put(e.request, clone)).catch(() => {});
                return resp;
              }).catch(() => cached);
            })
          );
        });
      `;
      const swBlob = new Blob([swCode], { type: 'application/javascript' });
      const swUrl = URL.createObjectURL(swBlob);
      navigator.serviceWorker.register(swUrl).catch(() => {
        // Blob SW registration may be restricted in sandboxed preview iframes; works on standard HTTPS hosting
      });
    }
  } catch {
    // Safe fallback
  }
}

// ============================================================================
// 7. HELPER UTILITIES
// ============================================================================

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 o';
  const k = 1024;
  const sizes = ['o', 'Ko', 'Mo', 'Go'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

function suggestNextParticipantCode(sessions: VoidSessionRecord[]): string {
  let maxNum = 0;
  for (const s of sessions) {
    const match = s.setup.participantCode.match(/^P(\d+)$/i);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `P${String(maxNum + 1).padStart(3, '0')}`;
}

function detectPhoneModelHint(): string {
  const ua = navigator.userAgent || '';
  const androidMatch = ua.match(/Android\s[\d.]+;\s([^;)]+)/i);
  if (androidMatch && androidMatch[1]) {
    return androidMatch[1].trim();
  }
  if (/iPhone/i.test(ua)) return 'Apple iPhone';
  return '';
}

function getBestVideoMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  if (typeof MediaRecorder === 'undefined') return 'video/webm';
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

// ============================================================================
// 8. FRAMING ILLUSTRATION SVG COMPONENT (ZERO EXTERNAL IMAGES)
// ============================================================================

const FramingIllustrationSvg: React.FC<{ darkMode: boolean }> = ({ darkMode }) => {
  const stroke = darkMode ? '#e2e8f0' : '#1e293b';
  const accent = '#0d9488';
  const danger = '#ef4444';

  return (
    <svg
      viewBox="0 0 360 170"
      className="w-full h-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80"
      role="img"
      aria-label="Schéma de cadrage de la cuvette uniquement"
    >
      {/* Left: Correct Framing */}
      <g transform="translate(14, 14)">
        <rect
          x="0"
          y="0"
          width="156"
          height="142"
          rx="10"
          fill={darkMode ? '#0f172a' : '#ffffff'}
          stroke={accent}
          strokeWidth="2.5"
        />
        {/* Toilet bowl top-down / angled sketch */}
        <ellipse cx="78" cy="84" rx="44" ry="34" fill="none" stroke={stroke} strokeWidth="2.5" />
        <ellipse cx="78" cy="87" rx="30" ry="22" fill="#ccfbf1" fillOpacity="0.35" stroke={accent} strokeWidth="2" />
        {/* Urine stream arc */}
        <path
          d="M 78 36 Q 82 60 78 86"
          fill="none"
          stroke="#f59e0b"
          strokeWidth="3"
          strokeDasharray="4 2"
          strokeLinecap="round"
        />
        {/* Crop brackets */}
        <path d="M 24 38 L 24 28 L 36 28" fill="none" stroke={accent} strokeWidth="2.5" />
        <path d="M 132 38 L 132 28 L 120 28" fill="none" stroke={accent} strokeWidth="2.5" />
        <path d="M 24 114 L 24 124 L 36 124" fill="none" stroke={accent} strokeWidth="2.5" />
        <path d="M 132 114 L 132 124 L 120 124" fill="none" stroke={accent} strokeWidth="2.5" />
        <text
          x="78"
          y="18"
          textAnchor="middle"
          fill={accent}
          fontSize="11"
          fontWeight="bold"
        >
          ✓ CUVETTE + JET UNIQUEMENT
        </text>
      </g>

      {/* Right: Forbidden Framing */}
      <g transform="translate(190, 14)">
        <rect
          x="0"
          y="0"
          width="156"
          height="142"
          rx="10"
          fill={darkMode ? '#0f172a' : '#ffffff'}
          stroke={danger}
          strokeWidth="2.5"
        />
        {/* Silhouette person forbidden */}
        <circle cx="78" cy="48" r="14" fill="none" stroke={stroke} strokeWidth="2" />
        <path
          d="M 52 94 C 52 70, 104 70, 104 94 L 104 122 L 52 122 Z"
          fill="none"
          stroke={stroke}
          strokeWidth="2"
        />
        {/* Red Cross */}
        <line x1="36" y1="32" x2="120" y2="124" stroke={danger} strokeWidth="3.5" strokeLinecap="round" />
        <line x1="120" y1="32" x2="36" y2="124" stroke={danger} strokeWidth="3.5" strokeLinecap="round" />
        <text
          x="78"
          y="18"
          textAnchor="middle"
          fill={danger}
          fontSize="11"
          fontWeight="bold"
        >
          ✕ JAMAIS VISAGE / CORPS
        </text>
      </g>
    </svg>
  );
};

// ============================================================================
// 9. MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  // Theme & Global Preferences
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('uroflow_theme') === 'dark';
  });
  const [maxDurationSec, setMaxDurationSec] = useState<number>(() => {
    const saved = localStorage.getItem('uroflow_max_duration');
    return saved ? parseInt(saved, 10) : 120;
  });

  // Navigation & Stored Sessions
  const [screen, setScreen] = useState<Screen>('home');
  const [sessions, setSessions] = useState<VoidSessionRecord[]>([]);
  const [storageEstimate, setStorageEstimate] = useState<{
    usageBytes: number;
    quotaBytes: number;
    remainingBytes: number;
  } | null>(null);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [toastMessage, setToastMessage] = useState<{
    text: string;
    type: 'info' | 'success' | 'error';
  } | null>(null);

  // Consent State
  const [consentChecked, setConsentChecked] = useState<boolean>(false);
  const [ethicsNumber, setEthicsNumber] = useState<string>(() => {
    return localStorage.getItem('uroflow_ethics_number') || '';
  });

  // Session Setup State
  const [setupData, setSetupData] = useState<SessionSetupMetadata>({
    participantCode: 'P001',
    sex: 'M',
    posture: 'Debout',
    ageRange: '30-39',
    phoneModel: detectPhoneModelHint(),
    distanceCm: '40',
    heightCm: '55',
    orientation: 'Portrait',
    toiletType: 'Cuvette céramique',
    waterLevel: 'Normal',
    doorStatus: 'Fermée',
    fanNoise: 'Désactivé',
    referenceDevice: 'Laborie Urocap',
  });

  // Media / Hardware Error State
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [cameraFacingMode, setCameraFacingMode] = useState<'environment' | 'user'>('environment');

  // Calibration State
  const [calibrationResult, setCalibrationResult] = useState<{
    durationSec: number;
    avgDbSplApprox: number;
    peakDbSplApprox: number;
    avgDbfs: number;
    status: 'green' | 'orange' | 'red';
    timestampIso: string;
  } | null>(null);

  // Draft Recorded Void (between Recording -> Review -> Saved)
  const [draftVoid, setDraftVoid] = useState<{
    record: VoidSessionRecord;
    audioWavBlob: Blob;
    videoBlob: Blob;
    videoPreviewUrl: string;
    audioPreviewUrl: string;
  } | null>(null);

  // Export Progress
  const [isExporting, setIsExporting] = useState<boolean>(false);

  // Apply Dark Mode to root container
  useEffect(() => {
    localStorage.setItem('uroflow_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('uroflow_max_duration', String(maxDurationSec));
  }, [maxDurationSec]);

  // Initialize PWA Manifest & Service Worker + Install Prompt Listener
  useEffect(() => {
    setupInlinePwa();
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const showToast = useCallback(
    (text: string, type: 'info' | 'success' | 'error' = 'info') => {
      setToastMessage({ text, type });
      setTimeout(() => {
        setToastMessage((prev) => (prev?.text === text ? null : prev));
      }, 4000);
    },
    []
  );

  const refreshSessionsAndStorage = useCallback(async () => {
    try {
      const list = await getAllSessionsFromDB();
      setSessions(list);
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        const usage = est.usage || 0;
        const quota = est.quota || 0;
        setStorageEstimate({
          usageBytes: usage,
          quotaBytes: quota,
          remainingBytes: Math.max(0, quota - usage),
        });
      }
    } catch (err) {
      console.error('Erreur lecture IndexedDB:', err);
    }
  }, []);

  useEffect(() => {
    refreshSessionsAndStorage();
  }, [refreshSessionsAndStorage]);

  // Start a new session flow
  const handleStartNewSessionFlow = () => {
    setConsentChecked(false);
    setMediaError(null);
    setCalibrationResult(null);
    setSetupData((prev) => ({
      ...prev,
      participantCode: suggestNextParticipantCode(sessions),
      phoneModel: prev.phoneModel || detectPhoneModelHint(),
    }));
    setScreen('consent');
  };

  const handleInstallPwa = async () => {
    if (!deferredInstallPrompt) {
      setScreen('settings');
      showToast(
        'Utilisez le menu Chrome (⋮) > "Ajouter à l’écran d’accueil".',
        'info'
      );
      return;
    }
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('UroFlow Collect installé sur l’écran d’accueil.', 'success');
    }
    setDeferredInstallPrompt(null);
  };

  // Cleanup blob URLs when draft is discarded
  const clearDraftVoid = () => {
    if (draftVoid) {
      URL.revokeObjectURL(draftVoid.videoPreviewUrl);
      URL.revokeObjectURL(draftVoid.audioPreviewUrl);
      setDraftVoid(null);
    }
  };

  const lowStorageWarning =
    storageEstimate !== null &&
    storageEstimate.quotaBytes > 0 &&
    storageEstimate.remainingBytes < 500 * 1024 * 1024;

  // ============================================================================
  // RENDER ROOT SHELL
  // ============================================================================

  return (
    <div className={darkMode ? 'dark' : ''}>
      <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col font-sans selection:bg-teal-600 selection:text-white">
        {/* Top Persistent Privacy & App Header */}
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="max-w-xl mx-auto flex items-center justify-between gap-2">
            <button
              onClick={() => {
                if (screen !== 'record') setScreen('home');
              }}
              className="flex items-center gap-2.5 text-left focus:outline-none"
              aria-label="Retour à l'accueil UroFlow Collect"
            >
              <div className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center shadow-sm shrink-0">
                <Mic className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold tracking-tight leading-tight">
                  UroFlow Collect
                </h1>
                <p className="text-[11px] font-medium text-teal-700 dark:text-teal-400 flex items-center gap-1">
                  <Lock className="w-3 h-3 shrink-0" />
                  Données stockées uniquement sur cet appareil
                </p>
              </div>
            </button>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setDarkMode((d) => !d)}
                className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition"
                aria-label={darkMode ? 'Activer le mode clair' : 'Activer le mode sombre'}
                title={darkMode ? 'Mode clair' : 'Mode sombre'}
              >
                {darkMode ? <Sun className="w-5 h-5 text-amber-400" /> : <Moon className="w-5 h-5 text-slate-700" />}
              </button>
            </div>
          </div>
        </header>

        {/* Global HTTPS / Security Banner if not secure context */}
        {typeof window !== 'undefined' && !window.isSecureContext && (
          <div className="bg-red-600 text-white px-4 py-2.5 text-sm font-semibold">
            <div className="max-w-xl mx-auto flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>
                Contexte non sécurisé (HTTP) détecté : l’accès caméra/microphone nécessite HTTPS ou localhost.
              </span>
            </div>
          </div>
        )}

        {/* Toast Notification */}
        {toastMessage && (
          <div className="fixed bottom-4 left-4 right-4 z-50 flex justify-center pointer-events-none">
            <div
              className={`max-w-md w-full px-4 py-3 rounded-xl shadow-lg text-sm font-semibold flex items-center gap-2.5 pointer-events-auto ${
                toastMessage.type === 'error'
                  ? 'bg-red-600 text-white'
                  : toastMessage.type === 'success'
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-800 text-white border border-slate-700'
              }`}
            >
              <Info className="w-5 h-5 shrink-0" />
              <span>{toastMessage.text}</span>
            </div>
          </div>
        )}

        {/* Main Screen Router */}
        <main className="flex-1 w-full max-w-xl mx-auto px-4 py-5 flex flex-col">
          {screen === 'home' && (
            <HomeScreen
              sessionsCount={sessions.length}
              storageEstimate={storageEstimate}
              lowStorageWarning={lowStorageWarning}
              canInstallPwa={Boolean(deferredInstallPrompt)}
              onInstallPwa={handleInstallPwa}
              onNewSession={handleStartNewSessionFlow}
              onOpenSessions={() => setScreen('sessions')}
              onOpenExport={() => setScreen('export')}
              onOpenSettings={() => setScreen('settings')}
            />
          )}

          {screen === 'consent' && (
            <ConsentScreen
              consentChecked={consentChecked}
              setConsentChecked={setConsentChecked}
              ethicsNumber={ethicsNumber}
              setEthicsNumber={(val) => {
                setEthicsNumber(val);
                localStorage.setItem('uroflow_ethics_number', val);
              }}
              onBack={() => setScreen('home')}
              onNext={() => setScreen('setup')}
            />
          )}

          {screen === 'setup' && (
            <SetupScreen
              setupData={setupData}
              setSetupData={setSetupData}
              onBack={() => setScreen('consent')}
              onNext={() => setScreen('guide')}
            />
          )}

          {screen === 'guide' && (
            <SetupGuideScreen
              darkMode={darkMode}
              cameraFacingMode={cameraFacingMode}
              setCameraFacingMode={setCameraFacingMode}
              mediaError={mediaError}
              setMediaError={setMediaError}
              onBack={() => setScreen('setup')}
              onNext={() => setScreen('calibration')}
            />
          )}

          {screen === 'calibration' && (
            <CalibrationScreen
              existingResult={calibrationResult}
              onComplete={(res) => setCalibrationResult(res)}
              onBack={() => setScreen('guide')}
              onNext={() => setScreen('record')}
            />
          )}

          {screen === 'record' && calibrationResult && (
            <RecordingScreen
              ethicsNumber={ethicsNumber}
              setupData={setupData}
              calibrationResult={calibrationResult}
              cameraFacingMode={cameraFacingMode}
              setCameraFacingMode={setCameraFacingMode}
              maxDurationSec={maxDurationSec}
              onCancel={() => setScreen('calibration')}
              onFinished={(draft) => {
                clearDraftVoid();
                setDraftVoid(draft);
                setScreen('review');
              }}
            />
          )}

          {screen === 'review' && draftVoid && (
            <ReviewScreen
              draft={draftVoid}
              onKeep={async (finalRecord, attachmentBlob, attachmentName) => {
                await saveSessionToDB(finalRecord, {
                  id: finalRecord.id,
                  audioWavBlob: draftVoid.audioWavBlob,
                  videoBlob: draftVoid.videoBlob,
                  referenceAttachmentBlob: attachmentBlob,
                  referenceAttachmentName: attachmentName,
                });
                clearDraftVoid();
                await refreshSessionsAndStorage();
                showToast('Session enregistrée localement avec succès.', 'success');
                setScreen('home');
              }}
              onRedo={() => {
                clearDraftVoid();
                setScreen('record');
              }}
              onDiscard={() => {
                clearDraftVoid();
                showToast('Enregistrement supprimé.', 'info');
                setScreen('home');
              }}
            />
          )}

          {screen === 'sessions' && (
            <SessionsListScreen
              sessions={sessions}
              onBack={() => setScreen('home')}
              onDelete={async (id) => {
                await deleteSessionFromDB(id);
                await refreshSessionsAndStorage();
                showToast('Session supprimée de l’appareil.', 'info');
              }}
              onUpdateSession={async (updated, attBlob, attName) => {
                await updateSessionMetadataInDB(updated, attBlob, attName);
                await refreshSessionsAndStorage();
                showToast('Résultats de référence mis à jour.', 'success');
              }}
            />
          )}

          {screen === 'export' && (
            <ExportScreen
              sessions={sessions}
              isExporting={isExporting}
              setIsExporting={setIsExporting}
              showToast={showToast}
              onBack={() => setScreen('home')}
            />
          )}

          {screen === 'settings' && (
            <SettingsScreen
              darkMode={darkMode}
              setDarkMode={setDarkMode}
              maxDurationSec={maxDurationSec}
              setMaxDurationSec={setMaxDurationSec}
              storageEstimate={storageEstimate}
              sessionsCount={sessions.length}
              onBack={() => setScreen('home')}
              onPurgeAll={async () => {
                await clearAllDataFromDB();
                await refreshSessionsAndStorage();
                showToast('Toutes les données locales ont été définitivement supprimées.', 'info');
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

// ============================================================================
// SCREEN 1: HOME ("Accueil")
// ============================================================================

const HomeScreen: React.FC<{
  sessionsCount: number;
  storageEstimate: { usageBytes: number; quotaBytes: number; remainingBytes: number } | null;
  lowStorageWarning: boolean;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  onNewSession: () => void;
  onOpenSessions: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
}> = ({
  sessionsCount,
  storageEstimate,
  lowStorageWarning,
  canInstallPwa,
  onInstallPwa,
  onNewSession,
  onOpenSessions,
  onOpenExport,
  onOpenSettings,
}) => {
  return (
    <div className="flex flex-col gap-5 flex-1 justify-between">
      <div className="space-y-4">
        {/* Study Protocol Banner */}
        <div className="p-4 rounded-2xl bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800/80">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-6 h-6 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-bold text-teal-950 dark:text-teal-200">
                Collecte Clinique Hors-Ligne — Débitmétrie Acoustique
              </p>
              <p className="text-teal-800 dark:text-teal-300 mt-1 leading-relaxed">
                Enregistrement synchronisé <strong>Audio brut (WAV 44,1 kHz)</strong> +{' '}
                <strong>Vidéo</strong>. Aucune transmission réseau : <strong>100 % local</strong>.
              </p>
            </div>
          </div>
        </div>

        {/* Primary Action Buttons */}
        <div className="grid grid-cols-1 gap-3.5 pt-1">
          <button
            onClick={onNewSession}
            className="w-full p-5 rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white shadow-md transition flex items-center justify-between"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-white/15 flex items-center justify-center">
                <Plus className="w-7 h-7" />
              </div>
              <div className="text-left">
                <span className="block text-xl font-extrabold">Nouvelle session</span>
                <span className="block text-xs text-teal-100 mt-0.5">
                  Consentement, cadrage, calibration & acquisition
                </span>
              </div>
            </div>
            <ArrowRight className="w-6 h-6 opacity-80" />
          </button>

          <button
            onClick={onOpenSessions}
            className="w-full p-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 hover:border-teal-600 dark:hover:border-teal-500 active:scale-[0.99] transition flex items-center justify-between"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-teal-700 dark:text-teal-400 flex items-center justify-center">
                <FolderOpen className="w-6 h-6" />
              </div>
              <div className="text-left">
                <span className="block text-lg font-bold">Sessions enregistrées</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Consulter, compléter les références ou supprimer
                </span>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full text-sm font-extrabold bg-teal-100 text-teal-900 dark:bg-teal-900/60 dark:text-teal-200">
              {sessionsCount}
            </span>
          </button>

          <button
            onClick={onOpenExport}
            className="w-full p-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 hover:border-teal-600 dark:hover:border-teal-500 active:scale-[0.99] transition flex items-center justify-between"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Download className="w-6 h-6" />
              </div>
              <div className="text-left">
                <span className="block text-lg font-bold">Exporter</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Archive ZIP (WAV, Vidéo, JSON, CSV maître)
                </span>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-slate-400" />
          </button>

          <button
            onClick={onOpenSettings}
            className="w-full p-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 hover:border-teal-600 dark:hover:border-teal-500 active:scale-[0.99] transition flex items-center justify-between"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center">
                <Settings className="w-6 h-6" />
              </div>
              <div className="text-left">
                <span className="block text-lg font-bold">Paramètres & Guide</span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Durée max, installation Android, purge des données
                </span>
              </div>
            </div>
            <ArrowRight className="w-5 h-5 text-slate-400" />
          </button>
        </div>
      </div>

      {/* Bottom Storage & PWA Install Footer */}
      <div className="space-y-3 pt-4">
        {lowStorageWarning && (
          <div className="p-3.5 rounded-xl bg-amber-100 dark:bg-amber-950 border border-amber-400 dark:border-amber-700 text-amber-950 dark:text-amber-200 text-sm font-semibold flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Espace de stockage faible (&lt; 500 Mo restants). Exportez puis libérez de l’espace avant de continuer.
            </span>
          </div>
        )}

        <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-slate-500 shrink-0" />
            <div className="text-xs">
              <span className="font-bold block text-slate-700 dark:text-slate-200">
                Stockage local IndexedDB
              </span>
              {storageEstimate ? (
                <span className="text-slate-500 dark:text-slate-400">
                  Utilisé : {formatBytes(storageEstimate.usageBytes)} • Libre :{' '}
                  {formatBytes(storageEstimate.remainingBytes)}
                </span>
              ) : (
                <span className="text-slate-500">Estimation indisponible</span>
              )}
            </div>
          </div>

          <button
            onClick={onInstallPwa}
            className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5 shrink-0"
          >
            <Smartphone className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            {canInstallPwa ? 'Installer PWA' : 'Aide Android'}
          </button>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// SCREEN 2: CONSENT SCREEN ("Consentement éclairé" - Mandatory Gate)
// ============================================================================

const ConsentScreen: React.FC<{
  consentChecked: boolean;
  setConsentChecked: (val: boolean) => void;
  ethicsNumber: string;
  setEthicsNumber: (val: string) => void;
  onBack: () => void;
  onNext: () => void;
}> = ({
  consentChecked,
  setConsentChecked,
  ethicsNumber,
  setEthicsNumber,
  onBack,
  onNext,
}) => {
  const isValid = consentChecked && ethicsNumber.trim().length >= 2;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Étape 1 / 5 — Éthique & Réglementation
          </span>
          <h2 className="text-xl font-extrabold">Consentement éclairé</h2>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-sm text-amber-950 dark:text-amber-200 space-y-2">
        <p className="font-bold flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
          Vérification obligatoire avant toute acquisition
        </p>
        <p className="leading-relaxed">
          L’enregistrement audio et vidéo ne peut débuter qu’après signature du formulaire de consentement éclairé écrit par le participant et saisie du numéro d’approbation du comité d’éthique.
        </p>
      </div>

      <div className="space-y-4 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800">
        {/* Ethics Approval Number */}
        <div>
          <label
            htmlFor="ethics-input"
            className="block text-sm font-bold mb-1.5"
          >
            N° d’approbation éthique <span className="text-red-600">*</span>
          </label>
          <input
            id="ethics-input"
            type="text"
            value={ethicsNumber}
            onChange={(e) => setEthicsNumber(e.target.value)}
            placeholder="Ex. CE-2026-0148"
            className="w-full px-4 py-3.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold text-base focus:border-teal-600 focus:outline-none"
          />
          <p className="text-xs text-slate-500 mt-1">
            Mémorisé localement pour les sessions suivantes du même protocole.
          </p>
        </div>

        {/* Written Informed Consent Checkbox */}
        <label className="flex items-start gap-3.5 p-4 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="w-6 h-6 mt-0.5 rounded accent-teal-700 shrink-0"
          />
          <span className="text-base font-bold leading-snug">
            Le consentement éclairé écrit a été obtenu{' '}
            <span className="text-red-600">*</span>
            <span className="block text-xs font-normal text-slate-500 dark:text-slate-400 mt-1">
              Je confirme que le participant a été informé des modalités de cadrage (cuvette uniquement, sans visage ni organes génitaux) et du stockage local pseudonymisé.
            </span>
          </span>
        </label>
      </div>

      {!isValid && (
        <p className="text-xs font-semibold text-red-600 dark:text-red-400 text-center">
          Veuillez cocher le consentement et renseigner le N° d’approbation éthique pour débloquer la session.
        </p>
      )}

      <button
        disabled={!isValid}
        onClick={onNext}
        className={`w-full py-4 px-5 rounded-2xl font-extrabold text-lg flex items-center justify-center gap-2 transition ${
          isValid
            ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-md'
            : 'bg-slate-300 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
        }`}
      >
        <span>Continuer vers la configuration</span>
        <ArrowRight className="w-5 h-5" />
      </button>
    </div>
  );
};

// ============================================================================
// SCREEN 3: SESSION SETUP FORM ("Configuration de la session")
// ============================================================================

const SetupScreen: React.FC<{
  setupData: SessionSetupMetadata;
  setSetupData: React.Dispatch<React.SetStateAction<SessionSetupMetadata>>;
  onBack: () => void;
  onNext: () => void;
}> = ({ setupData, setSetupData, onBack, onNext }) => {
  const updateField = <K extends keyof SessionSetupMetadata>(
    key: K,
    val: SessionSetupMetadata[K]
  ) => {
    setSetupData((prev) => ({ ...prev, [key]: val }));
  };

  const isValid = setupData.participantCode.trim().length > 0;

  return (
    <div className="space-y-5 pb-6">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Étape 2 / 5 — Métadonnées de l’essai
          </span>
          <h2 className="text-xl font-extrabold">Configuration de la session</h2>
        </div>
      </div>

      {/* Participant Pseudonymized Block */}
      <section className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4">
        <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">
          Participant (Pseudonymisé)
        </h3>

        <div>
          <label className="block text-sm font-bold mb-1">
            Code participant <span className="text-red-600">*</span>
          </label>
          <input
            type="text"
            value={setupData.participantCode}
            onChange={(e) => updateField('participantCode', e.target.value.toUpperCase())}
            placeholder="Ex. P001"
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono font-bold text-lg"
          />
          <p className="text-xs text-slate-500 mt-1">
            Ne jamais inscrire de nom, initiale nominative ou date de naissance.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-bold mb-1">Sexe</label>
            <div className="grid grid-cols-2 gap-2">
              {(['M', 'F'] as const).map((sex) => (
                <button
                  key={sex}
                  type="button"
                  onClick={() => updateField('sex', sex)}
                  className={`py-3 rounded-xl font-bold border-2 transition ${
                    setupData.sex === sex
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  {sex === 'M' ? 'Masculin (M)' : 'Féminin (F)'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold mb-1">Posture</label>
            <div className="grid grid-cols-2 gap-2">
              {(['Debout', 'Assis'] as const).map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => updateField('posture', pos)}
                  className={`py-3 rounded-xl font-bold border-2 transition ${
                    setupData.posture === pos
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  {pos}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <label className="block text-sm font-bold mb-1">Tranche d’âge</label>
          <select
            value={setupData.ageRange}
            onChange={(e) => updateField('ageRange', e.target.value)}
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
          >
            <option value="18-29">18 – 29 ans</option>
            <option value="30-39">30 – 39 ans</option>
            <option value="40-49">40 – 49 ans</option>
            <option value="50-59">50 – 59 ans</option>
            <option value="60-69">60 – 69 ans</option>
            <option value="70+">70 ans et plus</option>
          </select>
        </div>
      </section>

      {/* Smartphone Geometry Block */}
      <section className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4">
        <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">
          Positionnement du Smartphone
        </h3>

        <div>
          <label className="block text-sm font-bold mb-1">Modèle de téléphone</label>
          <input
            type="text"
            value={setupData.phoneModel}
            onChange={(e) => updateField('phoneModel', e.target.value)}
            placeholder="Ex. Samsung Galaxy S23, Pixel 8..."
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-bold mb-1">
              Distance surface eau (cm)
            </label>
            <input
              type="number"
              inputMode="decimal"
              value={setupData.distanceCm}
              onChange={(e) => updateField('distanceCm', e.target.value)}
              placeholder="40"
              className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>

          <div>
            <label className="block text-sm font-bold mb-1">
              Hauteur téléphone (cm)
            </label>
            <input
              type="number"
              inputMode="decimal"
              value={setupData.heightCm}
              onChange={(e) => updateField('heightCm', e.target.value)}
              placeholder="55"
              className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-bold mb-1">Orientation</label>
          <div className="grid grid-cols-2 gap-2">
            {(['Portrait', 'Paysage'] as const).map((ori) => (
              <button
                key={ori}
                type="button"
                onClick={() => updateField('orientation', ori)}
                className={`py-3 rounded-xl font-bold border-2 transition ${
                  setupData.orientation === ori
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                }`}
              >
                {ori}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Toilet & Room Acoustics Block */}
      <section className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4">
        <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">
          Cuvette, Acoustique & Référence
        </h3>

        <div>
          <label className="block text-sm font-bold mb-1">Type de cuvette / réceptacle</label>
          <select
            value={setupData.toiletType}
            onChange={(e) =>
              updateField('toiletType', e.target.value as SessionSetupMetadata['toiletType'])
            }
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
          >
            <option value="Cuvette céramique">Cuvette céramique</option>
            <option value="Bassin plastique">Bassin plastique</option>
            <option value="Entonnoir débitmètre">Entonnoir débitmètre</option>
            <option value="Autre">Autre</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-bold mb-1">
            Niveau d’eau dans la cuvette (mL ou « Normal »)
          </label>
          <input
            type="text"
            value={setupData.waterLevel}
            onChange={(e) => updateField('waterLevel', e.target.value)}
            placeholder="Normal ou ex. 250 mL"
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm font-bold mb-1">Porte salle de bain</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(['Fermée', 'Ouverte'] as const).map((door) => (
                <button
                  key={door}
                  type="button"
                  onClick={() => updateField('doorStatus', door)}
                  className={`py-2.5 rounded-xl text-sm font-bold border-2 transition ${
                    setupData.doorStatus === door
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  {door}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-bold mb-1">Ventilation / bruit eau</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(['Désactivé', 'Activé'] as const).map((fan) => (
                <button
                  key={fan}
                  type="button"
                  onClick={() => updateField('fanNoise', fan)}
                  className={`py-2.5 rounded-xl text-sm font-bold border-2 transition ${
                    setupData.fanNoise === fan
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                  }`}
                >
                  {fan}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div>
          <label className="block text-sm font-bold mb-1">
            Débitmètre de référence
          </label>
          <input
            type="text"
            value={setupData.referenceDevice}
            onChange={(e) => updateField('referenceDevice', e.target.value)}
            placeholder="Ex. Laborie Urocap, Minze, CubeFlow..."
            className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
          />
        </div>
      </section>

      <button
        disabled={!isValid}
        onClick={onNext}
        className="w-full py-4 px-5 rounded-2xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 text-white font-extrabold text-lg shadow-md flex items-center justify-center gap-2"
      >
        <span>Vérifier le cadrage caméra</span>
        <ArrowRight className="w-5 h-5" />
      </button>
    </div>
  );
};

// ============================================================================
// SCREEN 4: SETUP GUIDE & FRAMING PREVIEW ("Guide d'installation")
// ============================================================================

const SetupGuideScreen: React.FC<{
  darkMode: boolean;
  cameraFacingMode: 'environment' | 'user';
  setCameraFacingMode: React.Dispatch<React.SetStateAction<'environment' | 'user'>>;
  mediaError: string | null;
  setMediaError: (err: string | null) => void;
  onBack: () => void;
  onNext: () => void;
}> = ({
  darkMode,
  cameraFacingMode,
  setCameraFacingMode,
  mediaError,
  setMediaError,
  onBack,
  onNext,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  useEffect(() => {
    let active = true;
    setMediaError(null);
    setCameraReady(false);

    async function startPreview() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setMediaError(
          'API Caméra/Microphone indisponible. Vérifiez que l’application est ouverte en HTTPS sur un navigateur compatible.'
        );
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: cameraFacingMode,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCameraReady(true);
      } catch (err: any) {
        if (!active) return;
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          setMediaError(
            'Accès à la caméra ou au microphone refusé. Veuillez autoriser les permissions dans les paramètres du navigateur.'
          );
        } else if (err?.name === 'NotFoundError') {
          setMediaError('Aucune caméra ou microphone détecté sur cet appareil.');
        } else {
          setMediaError(
            `Erreur d'initialisation caméra/micro (${err?.message || 'inconnue'}). Assurez-vous d'utiliser HTTPS.`
          );
        }
      }
    }

    startPreview();

    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [cameraFacingMode, setMediaError]);

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Étape 3 / 5 — Sécurité & Cadrage
          </span>
          <h2 className="text-xl font-extrabold">Guide d’installation</h2>
        </div>
      </div>

      {/* Illustrated Privacy & Framing Instructions */}
      <FramingIllustrationSvg darkMode={darkMode} />

      <ul className="text-sm space-y-1.5 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
        <li className="flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
          <span>
            Placez le téléphone sur un <strong>support stable</strong> ou le réservoir des toilettes (sans obstruer le microphone inférieur).
          </span>
        </li>
        <li className="flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
          <span>
            Cadrez <strong>uniquement la cuvette / surface de l’eau et le jet</strong>. Aucun visage ni organe génital ne doit être visible.
          </span>
        </li>
      </ul>

      {/* Live Camera Preview with Framing Overlay */}
      <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border-2 border-slate-300 dark:border-slate-700 shadow-inner">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover"
        />

        {/* Rectangular Framing Overlay */}
        <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-5">
          <div className="w-full h-full border-4 border-dashed border-amber-400 rounded-2xl flex flex-col justify-between p-3 bg-black/10">
            <div className="self-center bg-black/80 text-amber-300 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold tracking-wide text-center border border-amber-400/50">
              Cadrer uniquement la cuvette / le jet
            </div>
            <div className="self-center bg-red-600/90 text-white px-2.5 py-1 rounded text-[11px] font-bold">
              Hors cadre : visage & anatomie interdits
            </div>
          </div>
        </div>

        {/* Camera Flip Button */}
        <button
          type="button"
          onClick={() =>
            setCameraFacingMode((prev) =>
              prev === 'environment' ? 'user' : 'environment'
            )
          }
          className="absolute bottom-3 right-3 px-3 py-2 rounded-xl bg-slate-900/85 text-white text-xs font-bold flex items-center gap-1.5 border border-white/20"
        >
          <SwitchCamera className="w-4 h-4" />
          {cameraFacingMode === 'environment' ? 'Caméra arrière' : 'Caméra avant'}
        </button>
      </div>

      {mediaError && (
        <div className="p-4 rounded-2xl bg-red-100 dark:bg-red-950 border border-red-400 dark:border-red-800 text-red-900 dark:text-red-200 text-sm font-semibold flex items-start gap-2.5">
          <XCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
          <span>{mediaError}</span>
        </div>
      )}

      <button
        disabled={!cameraReady}
        onClick={onNext}
        className={`w-full py-4 px-5 rounded-2xl font-extrabold text-lg flex items-center justify-center gap-2 transition ${
          cameraReady
            ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-md'
            : 'bg-slate-300 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
        }`}
      >
        <span>Cadrage validé — Calibration audio</span>
        <ArrowRight className="w-5 h-5" />
      </button>
    </div>
  );
};

// ============================================================================
// SCREEN 5: AMBIENT NOISE CALIBRATION ("Calibration du bruit ambiant" - 10s)
// ============================================================================

const CalibrationScreen: React.FC<{
  existingResult: {
    durationSec: number;
    avgDbSplApprox: number;
    peakDbSplApprox: number;
    avgDbfs: number;
    status: 'green' | 'orange' | 'red';
    timestampIso: string;
  } | null;
  onComplete: (res: {
    durationSec: number;
    avgDbSplApprox: number;
    peakDbSplApprox: number;
    avgDbfs: number;
    status: 'green' | 'orange' | 'red';
    timestampIso: string;
  }) => void;
  onBack: () => void;
  onNext: () => void;
}> = ({ existingResult, onComplete, onBack, onNext }) => {
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(10);
  const [liveDb, setLiveDb] = useState<number | null>(null);
  const [calError, setCalError] = useState<string | null>(null);

  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (cleanupRef.current) cleanupRef.current();
    };
  }, []);

  const startCalibration = async () => {
    setCalError(null);
    setIsCalibrating(true);
    setSecondsLeft(10);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      const timeData = new Float32Array(analyser.fftSize);
      const dbSamples: number[] = [];
      const dbfsSamples: number[] = [];
      let peakDb = 0;

      const startTime = performance.now();
      const durationMs = 10000;

      const sampleTimer = window.setInterval(() => {
        const elapsed = performance.now() - startTime;
        const rem = Math.max(0, Math.ceil((durationMs - elapsed) / 1000));
        setSecondsLeft(rem);

        analyser.getFloatTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          sumSq += timeData[i] * timeData[i];
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        const dbfs = 20 * Math.log10(Math.max(rms, 1e-7));
        // Map dBFS (-90..0) to estimated room SPL (30..120 dB) for clear clinical acoustic feedback
        const approxSpl = Math.max(25, Math.min(115, dbfs + 98));

        dbfsSamples.push(dbfs);
        dbSamples.push(approxSpl);
        if (approxSpl > peakDb) peakDb = approxSpl;
        setLiveDb(approxSpl);

        if (elapsed >= durationMs) {
          finish();
        }
      }, 100);

      const finish = () => {
        window.clearInterval(sampleTimer);
        stream.getTracks().forEach((t) => t.stop());
        audioCtx.close().catch(() => {});
        cleanupRef.current = null;
        setIsCalibrating(false);

        const avgDb =
          dbSamples.length > 0
            ? dbSamples.reduce((a, b) => a + b, 0) / dbSamples.length
            : 40;
        const avgDbfs =
          dbfsSamples.length > 0
            ? dbfsSamples.reduce((a, b) => a + b, 0) / dbfsSamples.length
            : -58;

        const status: 'green' | 'orange' | 'red' =
          avgDb < 45 ? 'green' : avgDb <= 60 ? 'orange' : 'red';

        onComplete({
          durationSec: 10,
          avgDbSplApprox: Number(avgDb.toFixed(1)),
          peakDbSplApprox: Number(peakDb.toFixed(1)),
          avgDbfs: Number(avgDbfs.toFixed(1)),
          status,
          timestampIso: new Date().toISOString(),
        });
      };

      cleanupRef.current = () => {
        window.clearInterval(sampleTimer);
        stream.getTracks().forEach((t) => t.stop());
        audioCtx.close().catch(() => {});
      };
    } catch (err: any) {
      setIsCalibrating(false);
      setCalError(
        `Impossible d'accéder au microphone brut (${err?.message || 'Permission refusée'}).`
      );
    }
  };

  return (
    <div className="space-y-5 pb-6">
      <div className="flex items-center gap-3">
        <button
          disabled={isCalibrating}
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-40"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
            Étape 4 / 5 — Référence Acoustique
          </span>
          <h2 className="text-xl font-extrabold">Calibration du bruit ambiant</h2>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <p className="text-sm leading-relaxed">
          Enregistrez <strong>10 secondes de silence</strong> dans la salle de bain avant la miction afin de mesurer le bruit de fond sans traitement AGC ni suppression de bruit.
        </p>

        {/* Live or Final dB Gauge */}
        <div className="p-5 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {isCalibrating
              ? `Mesure en cours... (${secondsLeft} s restantes)`
              : existingResult
              ? 'Niveau ambiant mesuré'
              : 'En attente de calibration'}
          </div>

          <div className="text-5xl font-black tabular-nums">
            {isCalibrating && liveDb !== null
              ? `${liveDb.toFixed(1)}`
              : existingResult
              ? `${existingResult.avgDbSplApprox.toFixed(1)}`
              : '--.-'}
            <span className="text-xl font-bold text-slate-500 ml-1">dB</span>
          </div>

          {existingResult && !isCalibrating && (
            <div className="pt-2">
              {existingResult.status === 'green' && (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-extrabold bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-400">
                  <CheckCircle2 className="w-4 h-4" />
                  Environnement calme — Optimal (&lt; 45 dB)
                </span>
              )}
              {existingResult.status === 'orange' && (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-extrabold bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300 border border-amber-400">
                  <AlertTriangle className="w-4 h-4" />
                  Bruit modéré — Attention (45–60 dB)
                </span>
              )}
              {existingResult.status === 'red' && (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-extrabold bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-300 border border-red-400">
                  <XCircle className="w-4 h-4" />
                  Trop bruyant — Risque d’artefacts (&gt; 60 dB)
                </span>
              )}
              <p className="text-xs text-slate-500 mt-2">
                Pic : {existingResult.peakDbSplApprox.toFixed(1)} dB • Niveau brut :{' '}
                {existingResult.avgDbfs.toFixed(1)} dBFS
              </p>
            </div>
          )}
        </div>

        <button
          disabled={isCalibrating}
          onClick={startCalibration}
          className="w-full py-3.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <Volume2 className="w-5 h-5 text-teal-400" />
          <span>
            {isCalibrating
              ? `Calibration en cours (${secondsLeft}s)...`
              : existingResult
              ? 'Recalibrer le silence (10 s)'
              : 'Démarrer la calibration (10 s)'}
          </span>
        </button>
      </div>

      {calError && (
        <div className="p-3.5 rounded-xl bg-red-100 dark:bg-red-950 border border-red-400 text-red-900 dark:text-red-200 text-sm font-semibold">
          {calError}
        </div>
      )}

      <button
        disabled={!existingResult || isCalibrating}
        onClick={onNext}
        className={`w-full py-4 px-5 rounded-2xl font-extrabold text-lg flex items-center justify-center gap-2 transition ${
          existingResult && !isCalibrating
            ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-md'
            : 'bg-slate-300 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
        }`}
      >
        <span>Passer à l’enregistrement</span>
        <ArrowRight className="w-5 h-5" />
      </button>
    </div>
  );
};

// ============================================================================
// SCREEN 6: SYNCHRONIZED AUDIO (RAW WAV) + VIDEO RECORDING SCREEN
// ============================================================================

const RecordingScreen: React.FC<{
  ethicsNumber: string;
  setupData: SessionSetupMetadata;
  calibrationResult: {
    durationSec: number;
    avgDbSplApprox: number;
    peakDbSplApprox: number;
    avgDbfs: number;
    status: 'green' | 'orange' | 'red';
    timestampIso: string;
  };
  cameraFacingMode: 'environment' | 'user';
  setCameraFacingMode: React.Dispatch<React.SetStateAction<'environment' | 'user'>>;
  maxDurationSec: number;
  onCancel: () => void;
  onFinished: (draft: {
    record: VoidSessionRecord;
    audioWavBlob: Blob;
    videoBlob: Blob;
    videoPreviewUrl: string;
    audioPreviewUrl: string;
  }) => void;
}> = ({
  ethicsNumber,
  setupData,
  calibrationResult,
  cameraFacingMode,
  setCameraFacingMode,
  maxDurationSec,
  onCancel,
  onFinished,
}) => {
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Hardware & Recording Refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const wakeLockRef = useRef<any>(null);

  const pcmChunksRef = useRef<Float32Array[]>([]);
  const videoChunksRef = useRef<Blob[]>([]);
  const isRecordingRef = useRef<boolean>(false);
  const recordingStartPerfRef = useRef<number>(0);

  // Sync & Event Markers
  const audioStartSyncRef = useRef<SyncMarker | null>(null);
  const videoStartSyncRef = useRef<SyncMarker | null>(null);
  const syncStartMarkerRef = useRef<SyncMarker | null>(null);
  const mictionMarkersRef = useRef<MictionMarker[]>([]);

  // UI State
  const [isRecording, setIsRecording] = useState(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [whiteFlashActive, setWhiteFlashActive] = useState(false);
  const [showFramingGuide, setShowFramingGuide] = useState(true);
  const [mictionStarted, setMictionStarted] = useState(false);
  const [mictionEnded, setMictionEnded] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);

  // Initialize Combined Audio + Video Stream on Mount / Camera Switch
  useEffect(() => {
    let active = true;
    setStreamError(null);

    async function initStream() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: cameraFacingMode,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 1,
            sampleRate: 44100,
          },
        });

        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        mediaStreamRef.current = stream;
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream;
        }

        // Setup Live Audio Analyser for real-time meter
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const audioCtx = new AudioCtx({ sampleRate: 44100 });
        audioCtxRef.current = audioCtx;
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        analyserRef.current = analyser;
      } catch (err: any) {
        if (!active) return;
        setStreamError(
          `Erreur accès caméra/micro : ${err?.message || 'Permission refusée'}.`
        );
      }
    }

    initStream();

    return () => {
      active = false;
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [cameraFacingMode]);

  // Real-Time Waveform & Level Visualizer Loop
  useEffect(() => {
    let animId: number;
    const renderMeter = () => {
      const canvas = waveformCanvasRef.current;
      const analyser = analyserRef.current;
      if (canvas && analyser) {
        const rect = canvas.getBoundingClientRect();
        if (canvas.width !== Math.floor(rect.width) || canvas.height !== Math.floor(rect.height)) {
          canvas.width = Math.max(100, Math.floor(rect.width));
          canvas.height = Math.max(40, Math.floor(rect.height));
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const data = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(data);

          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          // Draw waveform
          ctx.strokeStyle = isRecordingRef.current ? '#14b8a6' : '#38bdf8';
          ctx.lineWidth = 2;
          ctx.beginPath();
          const sliceWidth = canvas.width / data.length;
          let x = 0;
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = data[i];
            sumSq += v * v;
            const y = ((v + 1) / 2) * canvas.height;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
            x += sliceWidth;
          }
          ctx.stroke();

          // RMS Level bar at bottom
          const rms = Math.sqrt(sumSq / data.length);
          const dbNorm = Math.max(0, Math.min(1, (20 * Math.log10(Math.max(rms, 1e-5)) + 70) / 70));
          ctx.fillStyle = dbNorm > 0.85 ? '#ef4444' : dbNorm > 0.6 ? '#f59e0b' : '#10b981';
          ctx.fillRect(0, canvas.height - 6, canvas.width * dbNorm, 6);
        }
      }
      animId = requestAnimationFrame(renderMeter);
    };
    animId = requestAnimationFrame(renderMeter);
    return () => cancelAnimationFrame(animId);
  }, []);

  // Trigger Visual White Flash (200 ms) + Audio Beep Sync Marker
  const triggerSyncFlashAndBeep = useCallback(
    (freqHz: number): SyncMarker => {
      const marker: SyncMarker = {
        perfNowMs: performance.now(),
        isoTimestamp: new Date().toISOString(),
        epochMs: Date.now(),
      };
      setWhiteFlashActive(true);
      setTimeout(() => setWhiteFlashActive(false), 200);
      if (audioCtxRef.current) {
        playSyncBeep(audioCtxRef.current, freqHz, 0.16);
      }
      return marker;
    },
    []
  );

  // Stop Recording & Finalize WAV + Video Files
  const handleStopRecording = useCallback(async () => {
    if (!isRecordingRef.current) return;
    isRecordingRef.current = false;
    setIsRecording(false);
    setIsFinalizing(true);

    // 1. Trigger Second Sync Marker on Stop
    const syncStopMarker = triggerSyncFlashAndBeep(880);
    const totalDurationSec = (syncStopMarker.perfNowMs - recordingStartPerfRef.current) / 1000;

    // 2. Release Screen Wake Lock
    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    // 3. Disconnect Audio Capture Nodes
    if (workletNodeRef.current) {
      workletNodeRef.current.disconnect();
      workletNodeRef.current = null;
    }
    if (scriptNodeRef.current) {
      scriptNodeRef.current.disconnect();
      scriptNodeRef.current = null;
    }

    // 4. Stop Video MediaRecorder and await final Blob
    const videoBlob: Blob = await new Promise((resolve) => {
      const mr = mediaRecorderRef.current;
      if (!mr || mr.state === 'inactive') {
        resolve(new Blob(videoChunksRef.current, { type: 'video/webm' }));
        return;
      }
      mr.onstop = () => {
        resolve(
          new Blob(videoChunksRef.current, {
            type: mr.mimeType || 'video/webm',
          })
        );
      };
      mr.stop();
    });

    // 5. Concatenate & Resample Raw PCM Audio to 44,100 Hz Mono 16-bit WAV
    const actualSampleRate = audioCtxRef.current?.sampleRate || 44100;
    const chunks = pcmChunksRef.current;
    const totalSamples = chunks.reduce((acc, c) => acc + c.length, 0);
    const mergedPcm = new Float32Array(totalSamples);
    let offset = 0;
    for (const c of chunks) {
      mergedPcm.set(c, offset);
      offset += c.length;
    }

    const resampledPcm = resampleLinear(mergedPcm, actualSampleRate, 44100);
    const audioWavBlob = encodeWavPcm16Mono(resampledPcm, 44100);

    // Extract actual video track settings
    const videoTrack = mediaStreamRef.current?.getVideoTracks()[0];
    const vSettings = videoTrack?.getSettings();

    const nowDate = new Date();
    const id = `${setupData.participantCode}_${nowDate
      .toISOString()
      .replace(/[:.]/g, '-')}`;

    const record: VoidSessionRecord = {
      id,
      createdAtIso: nowDate.toISOString(),
      createdAtEpoch: nowDate.getTime(),
      ethicsApprovalNumber: ethicsNumber.trim(),
      consentObtained: true,
      setup: { ...setupData },
      calibration: calibrationResult,
      recording: {
        durationSec: Number(totalDurationSec.toFixed(3)),
        sampleRate: 44100,
        audioChannels: 1,
        audioBitDepth: 16,
        videoMimeType: videoBlob.type || 'video/webm',
        cameraFacingMode,
        actualVideoWidth: vSettings?.width,
        actualVideoHeight: vSettings?.height,
        actualFrameRate: vSettings?.frameRate,
        audioStartTimestamp: audioStartSyncRef.current || syncStopMarker,
        videoStartTimestamp: videoStartSyncRef.current || syncStopMarker,
        syncStartMarker: syncStartMarkerRef.current || syncStopMarker,
        syncStopMarker,
        mictionMarkers: [...mictionMarkersRef.current],
      },
      referenceResults: {
        qmax: '',
        qavg: '',
        voidedVolume: '',
        voidingTime: '',
        flowTime: '',
        notes: '',
      },
      deviceInfo: {
        userAgent: navigator.userAgent,
        platform: navigator.platform || 'unknown',
        language: navigator.language,
        appVersion: APP_VERSION,
      },
      status: 'En attente réf.',
      audioSizeBytes: audioWavBlob.size,
      videoSizeBytes: videoBlob.size,
    };

    const videoPreviewUrl = URL.createObjectURL(videoBlob);
    const audioPreviewUrl = URL.createObjectURL(audioWavBlob);

    setIsFinalizing(false);
    onFinished({
      record,
      audioWavBlob,
      videoBlob,
      videoPreviewUrl,
      audioPreviewUrl,
    });
  }, [
    calibrationResult,
    cameraFacingMode,
    ethicsNumber,
    onFinished,
    setupData,
    triggerSyncFlashAndBeep,
  ]);

  // Start Synchronized Audio + Video Recording
  const handleStartRecording = async () => {
    const stream = mediaStreamRef.current;
    const audioCtx = audioCtxRef.current;
    if (!stream || !audioCtx) return;

    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    // Request Screen Wake Lock during recording
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await (navigator as any).wakeLock.request('screen');
      }
    } catch {
      // Ignore if wakeLock denied
    }

    pcmChunksRef.current = [];
    videoChunksRef.current = [];
    mictionMarkersRef.current = [];
    setMictionStarted(false);
    setMictionEnded(false);
    setElapsedSec(0);

    // 1. Setup Raw PCM Capture (AudioWorklet with automatic ScriptProcessor fallback)
    const source = audioCtx.createMediaStreamSource(stream);
    let workletRegistered = false;

    if (typeof AudioWorkletNode !== 'undefined' && audioCtx.audioWorklet) {
      try {
        const processorCode = `
          class RawPcmRecorderProcessor extends AudioWorkletProcessor {
            process(inputs) {
              const input = inputs[0];
              if (input && input[0] && input[0].length > 0) {
                this.port.postMessage(new Float32Array(input[0]));
              }
              return true;
            }
          }
          registerProcessor('raw-pcm-recorder', RawPcmRecorderProcessor);
        `;
        const blob = new Blob([processorCode], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        await audioCtx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);

        const workletNode = new AudioWorkletNode(audioCtx, 'raw-pcm-recorder');
        workletNode.port.onmessage = (e) => {
          if (isRecordingRef.current && e.data instanceof Float32Array) {
            pcmChunksRef.current.push(e.data);
          }
        };
        source.connect(workletNode);
        workletNodeRef.current = workletNode;
        workletRegistered = true;
      } catch {
        workletRegistered = false;
      }
    }

    if (!workletRegistered) {
      // Fallback for sandboxed frames blocking Blob AudioWorklet
      const scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
      scriptNode.onaudioprocess = (e) => {
        if (isRecordingRef.current) {
          const ch0 = e.inputBuffer.getChannelData(0);
          pcmChunksRef.current.push(new Float32Array(ch0));
        }
      };
      source.connect(scriptNode);
      scriptNode.connect(audioCtx.destination);
      scriptNodeRef.current = scriptNode;
    }

    const audioStartTs: SyncMarker = {
      perfNowMs: performance.now(),
      isoTimestamp: new Date().toISOString(),
      epochMs: Date.now(),
    };
    audioStartSyncRef.current = audioStartTs;

    // 2. Setup Video-Only MediaRecorder on the same hardware stream
    const videoOnlyStream = new MediaStream(stream.getVideoTracks());
    const mimeType = getBestVideoMimeType();
    const mr = mimeType
      ? new MediaRecorder(videoOnlyStream, { mimeType, videoBitsPerSecond: 4_000_000 })
      : new MediaRecorder(videoOnlyStream);

    mr.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        videoChunksRef.current.push(e.data);
      }
    };

    const videoStartTs: SyncMarker = {
      perfNowMs: performance.now(),
      isoTimestamp: new Date().toISOString(),
      epochMs: Date.now(),
    };
    videoStartSyncRef.current = videoStartTs;

    isRecordingRef.current = true;
    recordingStartPerfRef.current = performance.now();
    setIsRecording(true);
    mr.start(500);
    mediaRecorderRef.current = mr;

    // 3. Trigger Audible Beep + 200ms White Full-Screen Sync Marker
    const syncStart = triggerSyncFlashAndBeep(1000);
    syncStartMarkerRef.current = syncStart;
  };

  // Timer & Auto-Stop at Max Duration
  useEffect(() => {
    if (!isRecording) return;
    const interval = window.setInterval(() => {
      const sec = (performance.now() - recordingStartPerfRef.current) / 1000;
      setElapsedSec(sec);
      if (sec >= maxDurationSec) {
        handleStopRecording();
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [isRecording, maxDurationSec, handleStopRecording]);

  // Log Miction Start / End Marker
  const logMictionMarker = (type: 'start' | 'end') => {
    if (!isRecordingRef.current) return;
    const nowPerf = performance.now();
    const relSec = (nowPerf - recordingStartPerfRef.current) / 1000;
    mictionMarkersRef.current.push({
      type,
      relativeSec: Number(relSec.toFixed(3)),
      perfNowMs: nowPerf,
      isoTimestamp: new Date().toISOString(),
    });
    if (type === 'start') setMictionStarted(true);
    if (type === 'end') setMictionEnded(true);
  };

  return (
    <div className="space-y-4 pb-6">
      {/* Full-Screen 200 ms White Sync Flash Overlay */}
      {whiteFlashActive && (
        <div
          className="fixed inset-0 z-50 bg-white pointer-events-none"
          aria-hidden="true"
        />
      )}

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          {!isRecording && !isFinalizing && (
            <button
              onClick={onCancel}
              className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              aria-label="Retour"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
              Participant : {setupData.participantCode} • Cal :{' '}
              {calibrationResult.avgDbSplApprox} dB
            </span>
            <h2 className="text-xl font-extrabold">
              {isRecording ? 'Enregistrement en cours' : 'Prêt à enregistrer'}
            </h2>
          </div>
        </div>

        {/* Recording Timer Pill */}
        <div
          className={`px-3.5 py-2 rounded-xl font-mono text-lg font-black tabular-nums flex items-center gap-2 ${
            isRecording
              ? 'bg-red-600 text-white animate-pulse'
              : 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
          }`}
        >
          <span className="w-2.5 h-2.5 rounded-full bg-current" />
          <span>
            {formatDuration(elapsedSec)} / {formatDuration(maxDurationSec)}
          </span>
        </div>
      </div>

      {/* Live Video Preview */}
      <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border-2 border-slate-300 dark:border-slate-700">
        <video
          ref={videoPreviewRef}
          autoPlay
          playsInline
          muted
          className="w-full h-full object-cover"
        />

        {showFramingGuide && (
          <div className="absolute inset-0 pointer-events-none p-4">
            <div className="w-full h-full border-2 border-dashed border-amber-400/80 rounded-xl flex items-start justify-center p-2">
              <span className="bg-black/75 text-amber-300 text-xs font-bold px-2.5 py-1 rounded">
                Cadrer uniquement la cuvette / le jet
              </span>
            </div>
          </div>
        )}

        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowFramingGuide((g) => !g)}
            className="px-3 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-bold border border-white/20"
          >
            {showFramingGuide ? 'Masquer repère' : 'Afficher repère'}
          </button>

          {!isRecording && (
            <button
              type="button"
              onClick={() =>
                setCameraFacingMode((m) =>
                  m === 'environment' ? 'user' : 'environment'
                )
              }
              className="px-3 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-bold flex items-center gap-1.5 border border-white/20"
            >
              <SwitchCamera className="w-4 h-4" />
              {cameraFacingMode === 'environment' ? 'Arrière' : 'Avant'}
            </button>
          )}
        </div>
      </div>

      {/* Live Raw Audio Level & Waveform Meter */}
      <div className="bg-slate-900 rounded-2xl p-3 border border-slate-700 space-y-1.5">
        <div className="flex items-center justify-between text-xs font-bold text-slate-300">
          <span className="flex items-center gap-1.5">
            <Mic className="w-4 h-4 text-teal-400" />
            Audio brut PCM 44,1 kHz (AGC/NS désactivés)
          </span>
          <span className="text-teal-400 font-mono">
            {isRecording ? 'CAPTURE WAV' : 'PRÊT'}
          </span>
        </div>
        <canvas
          ref={waveformCanvasRef}
          className="w-full h-14 rounded-lg block"
        />
      </div>

      {streamError && (
        <div className="p-3.5 rounded-xl bg-red-100 dark:bg-red-950 border border-red-400 text-red-900 dark:text-red-200 text-sm font-semibold">
          {streamError}
        </div>
      )}

      {/* Event Markers During Recording */}
      {isRecording && (
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => logMictionMarker('start')}
            className={`py-4 px-3 rounded-2xl font-extrabold text-sm sm:text-base border-2 flex flex-col items-center justify-center gap-1 transition active:scale-[0.98] ${
              mictionStarted
                ? 'bg-amber-500 text-slate-950 border-amber-600'
                : 'bg-amber-100 dark:bg-amber-950/70 text-amber-950 dark:text-amber-200 border-amber-400'
            }`}
          >
            <Flag className="w-5 h-5" />
            <span>Marqueur début de miction</span>
            {mictionStarted && (
              <span className="text-xs font-mono font-black">
                ✓ Enregistré
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => logMictionMarker('end')}
            className={`py-4 px-3 rounded-2xl font-extrabold text-sm sm:text-base border-2 flex flex-col items-center justify-center gap-1 transition active:scale-[0.98] ${
              mictionEnded
                ? 'bg-indigo-600 text-white border-indigo-700'
                : 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-950 dark:text-indigo-200 border-indigo-400'
            }`}
          >
            <Check className="w-5 h-5" />
            <span>Marqueur fin</span>
            {mictionEnded && (
              <span className="text-xs font-mono font-black">
                ✓ Enregistré
              </span>
            )}
          </button>
        </div>
      )}

      {/* Big Start / Stop Control */}
      {!isRecording ? (
        <button
          disabled={isFinalizing || Boolean(streamError)}
          onClick={handleStartRecording}
          className="w-full py-5 px-6 rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white font-black text-xl shadow-lg flex items-center justify-center gap-3 disabled:opacity-50"
        >
          <Play className="w-7 h-7 fill-current" />
          <span>{isFinalizing ? 'Encodage WAV & Vidéo...' : 'Démarrer'}</span>
        </button>
      ) : (
        <button
          onClick={handleStopRecording}
          className="w-full py-5 px-6 rounded-2xl bg-red-600 hover:bg-red-700 active:scale-[0.99] text-white font-black text-xl shadow-lg flex items-center justify-center gap-3"
        >
          <Square className="w-7 h-7 fill-current" />
          <span>Arrêter</span>
        </button>
      )}

      <p className="text-xs text-center text-slate-500 dark:text-slate-400">
        Un bip sonore et un flash blanc de 200 ms sont générés au démarrage et à l’arrêt pour la synchronisation audio/vidéo.
      </p>
    </div>
  );
};

// ============================================================================
// SCREEN 7: POST-RECORDING REVIEW & REFERENCE RESULTS ("Vérification")
// ============================================================================

const ReviewScreen: React.FC<{
  draft: {
    record: VoidSessionRecord;
    audioWavBlob: Blob;
    videoBlob: Blob;
    videoPreviewUrl: string;
    audioPreviewUrl: string;
  };
  onKeep: (
    finalRecord: VoidSessionRecord,
    attachmentBlob?: Blob,
    attachmentName?: string
  ) => Promise<void>;
  onRedo: () => void;
  onDiscard: () => void;
}> = ({ draft, onKeep, onRedo, onDiscard }) => {
  const [refData, setRefData] = useState<ReferenceResults>({
    qmax: '',
    qavg: '',
    voidedVolume: '',
    voidingTime: '',
    flowTime: '',
    notes: '',
  });
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    const hasAnyRef =
      refData.qmax.trim() !== '' ||
      refData.qavg.trim() !== '' ||
      refData.voidedVolume.trim() !== '';

    const finalRecord: VoidSessionRecord = {
      ...draft.record,
      referenceResults: {
        ...refData,
        attachmentFileName: attachmentFile?.name,
      },
      status: hasAnyRef ? 'Complet' : 'En attente réf.',
    };

    await onKeep(
      finalRecord,
      attachmentFile || undefined,
      attachmentFile?.name
    );
    setIsSaving(false);
  };

  return (
    <div className="space-y-5 pb-8">
      <div>
        <span className="text-xs font-bold uppercase tracking-wider text-teal-700 dark:text-teal-400">
          Étape 5 / 5 — Contrôle Qualité & Débitmétrie de Référence
        </span>
        <h2 className="text-xl font-extrabold">
          Vérification — {draft.record.setup.participantCode}
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Durée : {draft.record.recording.durationSec.toFixed(1)} s • Audio WAV :{' '}
          {formatBytes(draft.record.audioSizeBytes)} • Vidéo :{' '}
          {formatBytes(draft.record.videoSizeBytes)}
        </p>
      </div>

      {/* Video & Audio Playback Preview */}
      <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
        <video
          src={draft.videoPreviewUrl}
          controls
          playsInline
          className="w-full rounded-xl bg-black aspect-[4/3] object-contain"
        />
        <div>
          <label className="block text-xs font-bold text-slate-500 mb-1">
            Écoute piste audio brute (audio.wav — 44,1 kHz PCM 16-bit)
          </label>
          <audio src={draft.audioPreviewUrl} controls className="w-full h-10" />
        </div>
      </div>

      {/* Reference Uroflowmetry Metrics Form */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4">
        <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">
          Résultats de référence ({draft.record.setup.referenceDevice || 'Débitmètre'})
        </h3>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold mb-1">Qmax (mL/s)</label>
            <input
              type="number"
              step="0.1"
              inputMode="decimal"
              value={refData.qmax}
              onChange={(e) => setRefData({ ...refData, qmax: e.target.value })}
              placeholder="Ex. 18.4"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">Qavg (mL/s)</label>
            <input
              type="number"
              step="0.1"
              inputMode="decimal"
              value={refData.qavg}
              onChange={(e) => setRefData({ ...refData, qavg: e.target.value })}
              placeholder="Ex. 10.2"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">Volume uriné (mL)</label>
            <input
              type="number"
              step="1"
              inputMode="decimal"
              value={refData.voidedVolume}
              onChange={(e) =>
                setRefData({ ...refData, voidedVolume: e.target.value })
              }
              placeholder="Ex. 320"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold mb-1">Temps mictionnel (s)</label>
            <input
              type="number"
              step="0.1"
              inputMode="decimal"
              value={refData.voidingTime}
              onChange={(e) =>
                setRefData({ ...refData, voidingTime: e.target.value })
              }
              placeholder="Ex. 31.5"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>

          <div className="col-span-2">
            <label className="block text-xs font-bold mb-1">Temps d’écoulement (s)</label>
            <input
              type="number"
              step="0.1"
              inputMode="decimal"
              value={refData.flowTime}
              onChange={(e) =>
                setRefData({ ...refData, flowTime: e.target.value })
              }
              placeholder="Ex. 29.0"
              className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-semibold"
            />
          </div>
        </div>

        {/* Optional CSV Attachment */}
        <div>
          <label className="block text-xs font-bold mb-1">
            Importer le fichier CSV de l’appareil de référence (optionnel)
          </label>
          <input
            type="file"
            accept=".csv,.txt,text/csv"
            onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
            className="w-full text-xs file:mr-3 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:font-bold file:bg-teal-100 file:text-teal-900 dark:file:bg-teal-900 dark:file:text-teal-200"
          />
          {attachmentFile && (
            <p className="text-xs text-teal-700 dark:text-teal-400 font-semibold mt-1">
              Fichier joint : {attachmentFile.name}
            </p>
          )}
        </div>

        {/* Notes */}
        <div>
          <label className="block text-xs font-bold mb-1">Notes cliniques / observations</label>
          <textarea
            rows={2}
            value={refData.notes}
            onChange={(e) => setRefData({ ...refData, notes: e.target.value })}
            placeholder="Ex. Jet intermittent en fin de miction, aucun bruit parasite..."
            className="w-full px-3.5 py-2.5 rounded-xl border-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
          />
        </div>
      </div>

      {/* Three Decision Buttons: Garder / Refaire / Supprimer */}
      <div className="space-y-3">
        <button
          disabled={isSaving}
          onClick={handleSave}
          className="w-full py-4 px-5 rounded-2xl bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-lg shadow-md flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="w-6 h-6" />
          <span>{isSaving ? 'Sauvegarde...' : 'Garder et enregistrer'}</span>
        </button>

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onRedo}
            className="py-3.5 px-4 rounded-2xl bg-amber-100 dark:bg-amber-950/70 border-2 border-amber-400 text-amber-950 dark:text-amber-200 font-bold flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-5 h-5" />
            <span>Refaire</span>
          </button>

          {!confirmDiscard ? (
            <button
              type="button"
              onClick={() => setConfirmDiscard(true)}
              className="py-3.5 px-4 rounded-2xl bg-red-100 dark:bg-red-950/70 border-2 border-red-400 text-red-900 dark:text-red-200 font-bold flex items-center justify-center gap-2"
            >
              <Trash2 className="w-5 h-5" />
              <span>Supprimer</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onDiscard}
              className="py-3.5 px-4 rounded-2xl bg-red-600 text-white font-extrabold flex items-center justify-center gap-2"
            >
              <span>Confirmer suppression</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// SCREEN 8: SAVED SESSIONS LIST ("Sessions enregistrées")
// ============================================================================

const SessionsListScreen: React.FC<{
  sessions: VoidSessionRecord[];
  onBack: () => void;
  onDelete: (id: string) => Promise<void>;
  onUpdateSession: (
    updated: VoidSessionRecord,
    attBlob?: Blob,
    attName?: string
  ) => Promise<void>;
}> = ({ sessions, onBack, onDelete, onUpdateSession }) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingSession, setEditingSession] = useState<VoidSessionRecord | null>(null);
  const [editAttachment, setEditAttachment] = useState<File | null>(null);

  return (
    <div className="space-y-4 pb-8">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h2 className="text-xl font-extrabold">
            Sessions enregistrées ({sessions.length})
          </h2>
          <p className="text-xs text-slate-500">
            Stockées localement dans IndexedDB
          </p>
        </div>
      </div>

      {sessions.length === 0 ? (
        <div className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
          <FolderOpen className="w-10 h-10 text-slate-400 mx-auto" />
          <p className="font-bold text-slate-700 dark:text-slate-300">
            Aucune session enregistrée
          </p>
          <p className="text-xs text-slate-500">
            Démarrez une nouvelle session depuis l’écran d’accueil.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sessions.map((s) => {
            const dateStr = new Date(s.createdAtEpoch).toLocaleString('fr-FR', {
              dateStyle: 'short',
              timeStyle: 'short',
            });
            return (
              <div
                key={s.id}
                className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-lg text-teal-700 dark:text-teal-400">
                        {s.setup.participantCode}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          s.status === 'Complet'
                            ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {s.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {dateStr} • Durée : {s.recording.durationSec.toFixed(1)} s •{' '}
                      {s.setup.sex} / {s.setup.posture}
                    </p>
                  </div>

                  <div className="text-right text-xs text-slate-500">
                    <span className="block font-semibold">
                      {formatBytes(s.audioSizeBytes + s.videoSizeBytes)}
                    </span>
                    {s.referenceResults.qmax && (
                      <span className="text-teal-700 dark:text-teal-400 font-bold">
                        Qmax : {s.referenceResults.qmax} mL/s
                      </span>
                    )}
                  </div>
                </div>

                {/* Action Row */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <button
                    onClick={() => {
                      setEditingSession(s);
                      setEditAttachment(null);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold"
                  >
                    Éditer résultats réf.
                  </button>

                  {confirmDeleteId === s.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-bold"
                      >
                        Annuler
                      </button>
                      <button
                        onClick={async () => {
                          await onDelete(s.id);
                          setConfirmDeleteId(null);
                        }}
                        className="px-3 py-2 rounded-xl bg-red-600 text-white text-xs font-extrabold"
                      >
                        Confirmer
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(s.id)}
                      className="px-3 py-2 rounded-xl text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 text-xs font-bold flex items-center gap-1"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>Supprimer</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Reference Results Modal */}
      {editingSession && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 w-full max-w-md rounded-2xl p-5 space-y-4 border border-slate-700 max-h-[90vh] overflow-y-auto">
            <h3 className="text-lg font-extrabold">
              Résultats de référence — {editingSession.setup.participantCode}
            </h3>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">Qmax (mL/s)</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingSession.referenceResults.qmax}
                  onChange={(e) =>
                    setEditingSession({
                      ...editingSession,
                      referenceResults: {
                        ...editingSession.referenceResults,
                        qmax: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Qavg (mL/s)</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingSession.referenceResults.qavg}
                  onChange={(e) =>
                    setEditingSession({
                      ...editingSession,
                      referenceResults: {
                        ...editingSession.referenceResults,
                        qavg: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Volume uriné (mL)</label>
                <input
                  type="number"
                  value={editingSession.referenceResults.voidedVolume}
                  onChange={(e) =>
                    setEditingSession({
                      ...editingSession,
                      referenceResults: {
                        ...editingSession.referenceResults,
                        voidedVolume: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Temps mictionnel (s)</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingSession.referenceResults.voidingTime}
                  onChange={(e) =>
                    setEditingSession({
                      ...editingSession,
                      referenceResults: {
                        ...editingSession.referenceResults,
                        voidingTime: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-bold mb-1">Temps d’écoulement (s)</label>
                <input
                  type="number"
                  step="0.1"
                  value={editingSession.referenceResults.flowTime}
                  onChange={(e) =>
                    setEditingSession({
                      ...editingSession,
                      referenceResults: {
                        ...editingSession.referenceResults,
                        flowTime: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">
                Joindre / remplacer CSV appareil de référence
              </label>
              <input
                type="file"
                accept=".csv,.txt"
                onChange={(e) => setEditAttachment(e.target.files?.[0] || null)}
                className="w-full text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Notes</label>
              <textarea
                rows={2}
                value={editingSession.referenceResults.notes}
                onChange={(e) =>
                  setEditingSession({
                    ...editingSession,
                    referenceResults: {
                      ...editingSession.referenceResults,
                      notes: e.target.value,
                    },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setEditingSession(null)}
                className="flex-1 py-3 rounded-xl bg-slate-200 dark:bg-slate-800 font-bold"
              >
                Fermer
              </button>
              <button
                onClick={async () => {
                  const hasRef =
                    editingSession.referenceResults.qmax.trim() !== '' ||
                    editingSession.referenceResults.voidedVolume.trim() !== '';
                  const updated: VoidSessionRecord = {
                    ...editingSession,
                    referenceResults: {
                      ...editingSession.referenceResults,
                      attachmentFileName:
                        editAttachment?.name ||
                        editingSession.referenceResults.attachmentFileName,
                    },
                    status: hasRef ? 'Complet' : 'En attente réf.',
                  };
                  await onUpdateSession(
                    updated,
                    editAttachment || undefined,
                    editAttachment?.name
                  );
                  setEditingSession(null);
                }}
                className="flex-1 py-3 rounded-xl bg-teal-700 text-white font-extrabold"
              >
                Enregistrer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SCREEN 9: EXPORT SCREEN ("Exporter" — Offline ZIP Generator)
// ============================================================================

const ExportScreen: React.FC<{
  sessions: VoidSessionRecord[];
  isExporting: boolean;
  setIsExporting: (v: boolean) => void;
  showToast: (text: string, type?: 'info' | 'success' | 'error') => void;
  onBack: () => void;
}> = ({ sessions, isExporting, setIsExporting, showToast, onBack }) => {
  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleExportSessions = async (targetSessions: VoidSessionRecord[], zipName: string) => {
    if (targetSessions.length === 0) return;
    setIsExporting(true);
    try {
      const encoder = new TextEncoder();
      const entries: ZipEntryInput[] = [];

      // 1. Master sessions.csv
      const masterCsv = buildMasterSessionsCsv(targetSessions);
      entries.push({
        path: 'sessions.csv',
        data: encoder.encode(masterCsv),
      });

      // 2. Per-void folder
      for (const s of targetSessions) {
        const blobs = await getBlobsByIdFromDB(s.id);
        const folderName = s.id.replace(/[^a-zA-Z0-9_-]/g, '_');

        // metadata.json
        const metadataJson = JSON.stringify(s, null, 2);
        entries.push({
          path: `${folderName}/metadata.json`,
          data: encoder.encode(metadataJson),
        });

        // reference_results.csv
        const refCsv = buildSingleVoidReferenceCsv(s);
        entries.push({
          path: `${folderName}/reference_results.csv`,
          data: encoder.encode(refCsv),
        });

        if (blobs) {
          // audio.wav
          const audioBuf = new Uint8Array(await blobs.audioWavBlob.arrayBuffer());
          entries.push({
            path: `${folderName}/audio.wav`,
            data: audioBuf,
          });

          // video.mp4 or video.webm
          const videoExt = blobs.videoBlob.type.includes('mp4') ? 'mp4' : 'webm';
          const videoBuf = new Uint8Array(await blobs.videoBlob.arrayBuffer());
          entries.push({
            path: `${folderName}/video.${videoExt}`,
            data: videoBuf,
          });

          // Optional attached reference file
          if (blobs.referenceAttachmentBlob && blobs.referenceAttachmentName) {
            const attBuf = new Uint8Array(
              await blobs.referenceAttachmentBlob.arrayBuffer()
            );
            entries.push({
              path: `${folderName}/${blobs.referenceAttachmentName}`,
              data: attBuf,
            });
          }
        }
      }

      const zipBlob = createZipBlob(entries);
      triggerDownload(zipBlob, zipName);
      showToast(`Archive ${zipName} générée (${formatBytes(zipBlob.size)}).`, 'success');
    } catch (err: any) {
      showToast(`Erreur lors de l'export ZIP : ${err?.message || 'inconnue'}`, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h2 className="text-xl font-extrabold">Exporter les données</h2>
          <p className="text-xs text-slate-500">
            Génération locale d’archive ZIP hors-ligne
          </p>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <p className="text-sm leading-relaxed">
          Chaque archive <strong>.ZIP</strong> inclut le tableau global{' '}
          <code className="text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
            sessions.csv
          </code>{' '}
          ainsi qu’un dossier par miction contenant :
        </p>
        <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-1 list-disc pl-5">
          <li>
            <strong>audio.wav</strong> (PCM 16-bit, mono, 44,1 kHz brut)
          </li>
          <li>
            <strong>video.webm / .mp4</strong> (flux vidéo synchronisé)
          </li>
          <li>
            <strong>metadata.json</strong> (horodatages syncStart / syncStop, marqueurs, calibration)
          </li>
          <li>
            <strong>reference_results.csv</strong> + fichier CSV appareil de référence joint
          </li>
        </ul>

        <button
          disabled={sessions.length === 0 || isExporting}
          onClick={() => {
            const stamp = new Date().toISOString().slice(0, 10);
            handleExportSessions(sessions, `UroFlow_Export_Complet_${stamp}.zip`);
          }}
          className="w-full py-4 px-5 rounded-2xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-400 text-white font-extrabold text-base shadow-md flex items-center justify-center gap-2"
        >
          <Download className="w-5 h-5" />
          <span>
            {isExporting
              ? 'Génération du ZIP en cours...'
              : `Exporter toutes les sessions (${sessions.length})`}
          </span>
        </button>
      </div>

      {/* Individual Session Export */}
      {sessions.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">
            Ou exporter une session individuelle
          </h3>
          {sessions.map((s) => (
            <div
              key={s.id}
              className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
            >
              <div>
                <span className="font-mono font-bold text-teal-700 dark:text-teal-400">
                  {s.setup.participantCode}
                </span>
                <span className="block text-xs text-slate-500">
                  {new Date(s.createdAtEpoch).toLocaleString('fr-FR', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}{' '}
                  • {formatBytes(s.audioSizeBytes + s.videoSizeBytes)}
                </span>
              </div>

              <button
                disabled={isExporting}
                onClick={() =>
                  handleExportSessions(
                    [s],
                    `UroFlow_${s.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.zip`
                  )
                }
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-bold flex items-center gap-1.5"
              >
                <Download className="w-4 h-4 text-teal-600" />
                <span>ZIP</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ============================================================================
// SCREEN 10: SETTINGS & FRENCH README ("Paramètres & Guide Android")
// ============================================================================

const SettingsScreen: React.FC<{
  darkMode: boolean;
  setDarkMode: (v: boolean) => void;
  maxDurationSec: number;
  setMaxDurationSec: (v: number) => void;
  storageEstimate: { usageBytes: number; quotaBytes: number; remainingBytes: number } | null;
  sessionsCount: number;
  onBack: () => void;
  onPurgeAll: () => Promise<void>;
}> = ({
  darkMode,
  setDarkMode,
  maxDurationSec,
  setMaxDurationSec,
  storageEstimate,
  sessionsCount,
  onBack,
  onPurgeAll,
}) => {
  const [confirmStep, setConfirmStep] = useState<0 | 1>(0);

  const downloadFrenchReadme = () => {
    const blob = new Blob([FRENCH_README_TEXT], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'README_UroFlow_Collect_FR.md';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  return (
    <div className="space-y-5 pb-10">
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          aria-label="Retour"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h2 className="text-xl font-extrabold">Paramètres & Guide</h2>
          <p className="text-xs text-slate-500">Version {APP_VERSION}</p>
        </div>
      </div>

      {/* Appearance & Recording Max Duration */}
      <section className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-4">
        <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-500">
          Préférences de l’application
        </h3>

        <div className="flex items-center justify-between">
          <div>
            <span className="font-bold block text-sm">Thème d’affichage</span>
            <span className="text-xs text-slate-500">
              Contraste élevé adapté aux salles d’examen
            </span>
          </div>
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 font-bold text-sm flex items-center gap-2"
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'Mode Clair' : 'Mode Sombre'}</span>
          </button>
        </div>

        <div>
          <label className="block text-sm font-bold mb-1.5">
            Durée maximale d’enregistrement (arrêt automatique)
          </label>
          <div className="grid grid-cols-4 gap-2">
            {[60, 120, 180, 300].map((sec) => (
              <button
                key={sec}
                onClick={() => setMaxDurationSec(sec)}
                className={`py-2.5 rounded-xl font-bold text-sm border-2 ${
                  maxDurationSec === sec
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950'
                }`}
              >
                {sec} s
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* French README: Installation on Android & Export Guide */}
      <section className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-teal-700 dark:text-teal-400 flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4" />
            <span>Guide Android & Exportation (FR)</span>
          </h3>
          <button
            onClick={downloadFrenchReadme}
            className="px-3 py-1.5 rounded-lg bg-teal-100 dark:bg-teal-900/60 text-teal-900 dark:text-teal-200 text-xs font-bold flex items-center gap-1"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>README.md</span>
          </button>
        </div>

        <div className="text-xs sm:text-sm space-y-2.5 text-slate-700 dark:text-slate-300 leading-relaxed">
          <p className="font-bold text-slate-900 dark:text-white">
            1. Installer sur Android (Google Chrome) :
          </p>
          <ol className="list-decimal pl-5 space-y-1">
            <li>
              Ouvrez cette page en <strong>HTTPS</strong> dans <strong>Chrome</strong> sur le smartphone Android.
            </li>
            <li>
              Appuyez sur le menu <strong>⋮</strong> en haut à droite, puis sélectionnez{' '}
              <strong>« Ajouter à l’écran d’accueil »</strong> (ou <em>Installer l’application</em>).
            </li>
            <li>
              Lancez l’icône <strong>UroFlow Collect</strong> : l’application fonctionne désormais en plein écran et <strong>100 % hors-ligne</strong>.
            </li>
          </ol>

          <p className="font-bold text-slate-900 dark:text-white pt-1">
            2. Exporter et transférer les données :
          </p>
          <ol className="list-decimal pl-5 space-y-1">
            <li>
              Allez dans <strong>Exporter</strong> et téléchargez l’archive <strong>.ZIP</strong> (enregistrée dans le dossier <em>Téléchargements</em> du téléphone).
            </li>
            <li>
              Reliez le smartphone par câble USB-C au PC de l’étude (mode <em>Transfert de fichiers</em>) pour récupérer le ZIP sans passer par Internet.
            </li>
          </ol>
        </div>
      </section>

      {/* Storage & Purge All Local Data */}
      <section className="bg-red-50 dark:bg-red-950/30 p-4 rounded-2xl border border-red-300 dark:border-red-900 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-red-900 dark:text-red-300">
              Zone de gestion des données locales
            </h3>
            <p className="text-xs text-red-800 dark:text-red-400">
              {sessionsCount} session(s) enregistrée(s)
              {storageEstimate
                ? ` • ${formatBytes(storageEstimate.usageBytes)} utilisés`
                : ''}
            </p>
          </div>
          <Database className="w-5 h-5 text-red-600" />
        </div>

        {confirmStep === 0 ? (
          <button
            disabled={sessionsCount === 0}
            onClick={() => setConfirmStep(1)}
            className="w-full py-3.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-400 text-white font-bold text-sm flex items-center justify-center gap-2"
          >
            <Trash2 className="w-4 h-4" />
            <span>Supprimer toutes les données</span>
          </button>
        ) : (
          <div className="space-y-2">
            <p className="text-xs font-bold text-red-900 dark:text-red-200">
              Action irréversible : assurez-vous d’avoir exporté et vérifié votre archive ZIP avant de tout effacer.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setConfirmStep(0)}
                className="py-3 rounded-xl bg-white dark:bg-slate-800 font-bold text-sm"
              >
                Annuler
              </button>
              <button
                onClick={async () => {
                  await onPurgeAll();
                  setConfirmStep(0);
                }}
                className="py-3 rounded-xl bg-red-700 text-white font-extrabold text-sm"
              >
                Tout effacer définitivement
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
