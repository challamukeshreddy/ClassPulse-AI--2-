import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { DEMO_SESSION_IDS } from './demoKeys.ts';
import { getServerFirestore } from './firestore.ts';

const DEMO_CHILD_COLLECTIONS = ['attempts', 'responses', 'doubts', 'doubtClusters', 'votes', 'reports'] as const;

export interface DemoResetSummary {
  deletedCounts: Record<string, number>;
  totalDeleted: number;
}

/**
 * Performs strictly scoped deletion of clearly marked demo records only.
 *
 * Why queries include where('sessionId', '==', sid):
 * Firestore security rules require list queries on child collections to prove
 * resource.data.sessionId is valid. Scoping to the canonical demo session IDs
 * AND isDemo === true satisfies the rules and guarantees real student sessions
 * and responses are never queried or deleted.
 */
export async function deleteDemoDataOnServer(): Promise<DemoResetSummary> {
  const db = getServerFirestore();
  const deletedCounts: Record<string, number> = {};
  let totalDeleted = 0;

  for (const colName of DEMO_CHILD_COLLECTIONS) {
    let count = 0;
    for (const sessionId of DEMO_SESSION_IDS) {
      const q = query(
        collection(db, colName),
        where('sessionId', '==', sessionId),
        where('isDemo', '==', true),
        limit(400)
      );
      const snap = await getDocs(q);
      for (const docSnap of snap.docs) {
        if (docSnap.data()?.isDemo === true && docSnap.data()?.sessionId === sessionId) {
          await deleteDoc(doc(db, colName, docSnap.id));
          count += 1;
          totalDeleted += 1;
        }
      }
    }
    deletedCounts[colName] = count;
  }

  let deletedSessions = 0;
  for (const sessionId of DEMO_SESSION_IDS) {
    const sRef = doc(db, 'sessions', sessionId);
    const sSnap = await getDoc(sRef);
    if (sSnap.exists() && sSnap.data()?.isDemo === true) {
      await deleteDoc(sRef);
      deletedSessions += 1;
      totalDeleted += 1;
    }
  }
  deletedCounts.sessions = deletedSessions;

  return { deletedCounts, totalDeleted };
}
