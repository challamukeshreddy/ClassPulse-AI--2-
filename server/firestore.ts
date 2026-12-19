import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApps, initializeApp } from 'firebase/app';
import { getFirestore, type Firestore } from 'firebase/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedDb: Firestore | null = null;

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export function getServerFirestore(): Firestore {
  if (cachedDb) return cachedDb;

  const configPath = path.resolve(__dirname, '../firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const existing = getApps().find((a) => a.name === 'classpulse-server');
  const app = existing ?? initializeApp(config, 'classpulse-server');
  cachedDb = config.firestoreDatabaseId
    ? getFirestore(app, config.firestoreDatabaseId)
    : getFirestore(app);
  return cachedDb;
}
