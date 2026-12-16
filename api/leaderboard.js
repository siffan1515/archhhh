import { initializeApp, getApps } from 'firebase/app';
import {
    getFirestore,
    collection,
    getDocs,
    query,
    orderBy,
    limit,
    doc,
    getDoc,
    setDoc,
    serverTimestamp
} from 'firebase/firestore';

const firebaseConfig = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);
const COLLECTION_NAME = 'titanic_pixel_records';

export default async function handler(req, res) {
    if (!firebaseConfig.projectId || !firebaseConfig.apiKey) {
        return res.status(500).json({
            ok: false,
            error: 'Missing Firebase env vars on Vercel',
            projectId: firebaseConfig.projectId || null
        });
    }

    try {
        if (req.method === 'GET') {
            const q = query(collection(db, COLLECTION_NAME), orderBy('total', 'desc'), limit(20));
            const snap = await getDocs(q);
            const items = snap.docs.map(d => d.data());
            return res.status(200).json({
                ok: true,
                projectId: firebaseConfig.projectId,
                items
            });
        }

        if (req.method === 'POST') {
            const { name, driverScore, salvageScore, total } = req.body || {};
            const cleanName = String(name || '').trim().slice(0, 30);
            if (!cleanName || typeof total !== 'number') {
                return res.status(400).json({ ok: false, error: 'Invalid payload' });
            }

            // 以小寫玩家名稱作為文件 ID，確保同名玩家只保留最高分
            const docId = cleanName.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_-]/g, '_');
            const docRef = doc(db, COLLECTION_NAME, docId);
            const existing = await getDoc(docRef);

            if (!existing.exists() || total > (existing.data().total || 0)) {
                await setDoc(docRef, {
                    name: cleanName,
                    driverScore: Number(driverScore) || 0,
                    salvageScore: Number(salvageScore) || 0,
                    total: Number(total) || 0,
                    createdAt: serverTimestamp()
                });
            }

            return res.status(200).json({
                ok: true,
                projectId: firebaseConfig.projectId
            });
        }

        return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    } catch (err) {
        return res.status(500).json({
            ok: false,
            projectId: firebaseConfig.projectId,
            error: err.message
        });
    }
}