import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, collection, getDocs, addDoc, query, orderBy, limit, serverTimestamp } from 'firebase/firestore';

const firebaseConfig = {
    apiKey: process.env.FIREBASE_API_KEY,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN,
    databaseURL: process.env.FIREBASE_DATABASE_URL,
    projectId: process.env.FIREBASE_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_APP_ID,
    measurementId: process.env.FIREBASE_MEASUREMENT_ID
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];
const db = getFirestore(app);

export default async function handler(req, res) {
    try {
        // 1. 讀取前 10 名排行榜 (GET /api/leaderboard)
        if (req.method === 'GET') {
            const q = query(
                collection(db, 'titanic_pixel_records'),
                orderBy('total', 'desc'),
                limit(10)
            );
            const snap = await getDocs(q);
            const items = [];
            snap.forEach(doc => items.push(doc.data()));
            return res.status(200).json({ ok: true, items });
        }

        // 2. 寫入新玩家成績 (POST /api/leaderboard)
        if (req.method === 'POST') {
            const { name, driverScore, salvageScore, total } = req.body || {};

            // 後端二次防作弊驗證
            if (
                typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 16 ||
                typeof driverScore !== 'number' || driverScore < 0 || driverScore > 15000 ||
                typeof salvageScore !== 'number' || salvageScore < 0 || salvageScore > 10000 ||
                total !== driverScore + salvageScore
            ) {
                return res.status(400).json({ ok: false, error: '無效的分數資料' });
            }

            await addDoc(collection(db, 'titanic_pixel_records'), {
                name: name.trim(),
                driverScore,
                salvageScore,
                total,
                createdAt: serverTimestamp()
            });

            return res.status(200).json({ ok: true });
        }

        return res.status(405).json({ ok: false, error: '不支援的請求方式' });
    } catch (err) {
        console.error('Leaderboard API Error:', err);
        return res.status(500).json({ ok: false, error: '雲端資料庫連線失敗' });
    }
}