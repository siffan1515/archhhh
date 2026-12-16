import { initializeApp, getApps } from 'firebase/app';
import {
    getFirestore,
    collection,
    addDoc,
    getDocs,
    query,
    orderBy,
    limit,
    serverTimestamp
} from 'firebase/firestore';

const firebaseConfig = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID,
    measurementId: process.env.FIREBASE_MEASUREMENT_ID
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const db = getFirestore(app);
const COLLECTION_NAME = 'titanic_pixel_records';

export default async function handler(req, res) {
    if (req.method === 'GET') {
        try {
            // 撈取足夠多筆紀錄，並在伺服器端過濾出「每位玩家各自的最佳成績」
            const q = query(
                collection(db, COLLECTION_NAME),
                orderBy('total', 'desc'),
                limit(300)
            );
            const snap = await getDocs(q);

            const bestByPlayer = new Map();
            snap.forEach((doc) => {
                const d = doc.data();
                const rawName = String(d.name || '無名船長').trim();
                const key = rawName.toLowerCase();
                const total = Number(d.total) || 0;

                if (!bestByPlayer.has(key) || total > bestByPlayer.get(key).total) {
                    bestByPlayer.set(key, {
                        id: doc.id,
                        name: rawName,
                        driverScore: Number(d.driverScore) || 0,
                        salvageScore: Number(d.salvageScore) || 0,
                        total
                    });
                }
            });

            const items = Array.from(bestByPlayer.values()).sort((a, b) => b.total - a.total);
            return res.status(200).json({ ok: true, items });
        } catch (err) {
            console.error('Firestore GET error:', err);
            return res.status(500).json({ ok: false, error: '雲端資料庫連線失敗' });
        }
    }

    if (req.method === 'POST') {
        try {
            const { name, driverScore, salvageScore } = req.body || {};
            const cleanName = String(name || 'Jack Dawson').trim().slice(0, 16) || 'Jack Dawson';
            const dScore = Number(driverScore) || 0;
            const sScore = Number(salvageScore) || 0;
            const total = dScore + sScore;

            await addDoc(collection(db, COLLECTION_NAME), {
                name: cleanName,
                driverScore: dScore,
                salvageScore: sScore,
                total,
                createdAt: serverTimestamp()
            });

            return res.status(200).json({ ok: true });
        } catch (err) {
            const dScore = Math.min(15000, Math.max(0, Math.round(Number(driverScore) || 0)));
            const sScore = Math.min(10000, Math.max(0, Math.round(Number(salvageScore) || 0)));
            const total = dScore + sScore;
            return res.status(500).json({ ok: false, error: '成績寫入失敗' });
        }
    }

    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
}