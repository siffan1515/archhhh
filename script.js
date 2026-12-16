/**
 * RMS TITANIC 1912 | 冒險者大廳、冰海夜航、深海考古打撈與南安普敦登船港
 * 1. 遊戲前「冒險者公會大廳」(LOBBY_GUILD)：自帶「冒險者通行證」，可自由走動、改名、看榜單、出發遠征
 * 2. 遊戲後「南安普敦碼頭大廳」(LOBBY_DOCK)：依總分頒發「冒險者票 / 三等艙 / 二等艙 / 頭等艙」四級專屬可下載船票
 * 3. 排行榜透過 /api/leaderboard 後端代理與 Cloud Firestore 溝通，前端零金鑰暴露
 */

// ==========================================
// 0. 8-bit 復古合成音效引擎
// ==========================================
let audioCtx = null;
let isMuted = false;

function playTone(freq, type = 'square', duration = 0.12, vol = 0.08) {
    if (isMuted) return;
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        gain.gain.setValueAtTime(vol, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + duration);
    } catch (e) { }
}

function sfxPickup() {
    playTone(660, 'square', 0.08);
    setTimeout(() => playTone(880, 'square', 0.12), 60);
}

function sfxCrash() {
    playTone(130, 'sawtooth', 0.25, 0.14);
    setTimeout(() => playTone(95, 'sawtooth', 0.28, 0.12), 70);
}

function sfxBoost() {
    [440, 554, 659, 880].forEach((f, i) => {
        setTimeout(() => playTone(f, 'triangle', 0.12, 0.1), i * 55);
    });
}

function sfxSonarGrab() {
    playTone(520, 'sine', 0.1, 0.09);
    setTimeout(() => playTone(780, 'sine', 0.14, 0.09), 70);
}

function sfxShipHorn() {
    playTone(110, 'sawtooth', 0.65, 0.14);
    setTimeout(() => playTone(110, 'sawtooth', 0.85, 0.15), 750);
}

// ==========================================
// 1. 透過 Vercel 後端代理連線排行榜（前端零金鑰暴露）
// ==========================================
let cachedLeaderboard = [];

function initFirebase() {
    loadLeaderboard();
}

async function saveRecord(record) {
    const rawLocal = JSON.parse(localStorage.getItem('titanic_px_records_v5') || '[]');
    rawLocal.push(record);
    const dedupMap = new Map();
    rawLocal.forEach(r => {
        const key = String(r.name || '').trim().toLowerCase();
        if (!dedupMap.has(key) || r.total > dedupMap.get(key).total) {
            dedupMap.set(key, r);
        }
    });
    const sortedLocal = Array.from(dedupMap.values()).sort((a, b) => b.total - a.total);
    localStorage.setItem('titanic_px_records_v5', JSON.stringify(sortedLocal.slice(0, 50)));

    try {
        await fetch('/api/leaderboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(record)
        });
    } catch (e) { }

    await loadLeaderboard();
}

async function loadLeaderboard() {
    const listEl = document.getElementById('lb-list');
    const pill = document.getElementById('fb-status');
    let items = [];

    try {
        const res = await fetch('/api/leaderboard');
        const data = await res.json();
        if (res.ok && data.ok) {
            items = data.items || [];
            pill.textContent = '🟢 雲端連線';
        } else {
            pill.textContent = '🟠 權限受限(本機)';
        }
    } catch (e) {
        pill.textContent = '🟡 本機航誌';
    }

    if (items.length === 0) {
        const rawLocal = JSON.parse(localStorage.getItem('titanic_px_records_v5') || '[]');
        const map = new Map();
        rawLocal.forEach(r => {
            const key = String(r.name || '').trim().toLowerCase();
            if (!map.has(key) || r.total > map.get(key).total) {
                map.set(key, r);
            }
        });
        items = Array.from(map.values()).sort((a, b) => b.total - a.total);
    }

    cachedLeaderboard = items;
    syncLobbyPhantomsFromLeaderboard();

    if (items.length === 0) {
        listEl.innerHTML = '<li>尚無紀錄，快成為第一位登錄船長！</li>';
        return;
    }

    listEl.innerHTML = items
        .map(
            (r, idx) => `
      <li>
        <span><strong style="color:#fbbf24">#${idx + 1}</strong> ${escapeHtml(r.name)}</span>
        <span style="color:#38bdf8"><strong style="color:#fde047">${r.total}分</strong> (航${r.driverScore}/撈${r.salvageScore})</span>
      </li>
    `
        )
        .join('');
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// ==========================================
// 2. 遊戲狀態與大廳 NPC / 設施定義
// ==========================================
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const LANES = [95, 210, 325];

const state = {
    // 階段：TUT_LOBBY | LOBBY_GUILD | TUT1 | ACT1 | SINKING | TUT2 | ACT2 | CURATION | RESULT | LOBBY_DOCK
    phase: 'TUT_LOBBY',
    playerName: localStorage.getItem('titanic_player_name') || 'Jack Dawson',
    hasPlayed: false,
    hasTicket: true,
    ticketTier: null,
    ticketDataUrl: null,
    boardedShip: false,
    shipDepartOffset: 0,

    // 大廳小人狀態
    avatar: {
        x: 210,
        y: 410,
        targetX: null,
        targetY: null,
        dir: 'down',
        stepFrame: 0,
        pendingAction: null
    },
    keysPressed: {},
    nearbyStation: null,
    lobbyNpcs: [],

    // 第一幕
    act1Time: 60,
    driverScore: 0,
    maxKnots: 22.5,
    lane: 1,
    shipX: LANES[1],
    shipY: 485,
    fireballs: 0,
    boostTimer: 0,
    hitCooldown: 0,
    shake: 0,
    obstacles: [],
    megaWall: null,
    particles: [],
    stars: [],

    // 沉船轉場
    sinkTimer: 0,
    shipTilt: 0,
    depthMeters: 0,

    // 第二幕
    act2Time: 30,
    salvageScore: 0,
    spotX: 210,
    spotY: 320,
    seaItems: [],
    salvagedBag: [],
    auditLogs: [],
    unlockedTitleEgg: null,
    grapple: null
};

// 船票等級判定規則（未遊玩或低分發放冒險者票，達標依序升級三等/二等/頭等艙）
function getTicketTier(totalScore, hasPlayed = true) {
    if (!hasPlayed || totalScore < 1200) {
        return {
            id: 'ADVENTURER',
            shortLabel: '🧭 冒險者票',
            title: '白星公會 · 冒險者通行證',
            bannerTitle: '★ WHITE STAR GUILD · ADVENTURER PASS',
            deckCode: 'EXPLORER · DECK',
            stubClass: 'ADVENTURER',
            serialNo: 'NO. ADV-1912',
            bgOuter: '#1c1917',
            bgCard: '#f5efe2',
            borderMain: '#78350f',
            borderSub: '#d97706',
            headerBg: '#78350f',
            headerText: '#fef3c7',
            accentText: '#92400e',
            fieldBg: '#ebe1cc',
            isBoardingEligible: false,
            desc: hasPlayed
                ? '總分未達 1,200 分登船門檻，獲頒基礎冒險者紀念票（滿 1,200 分可解鎖三等艙登船資格）！'
                : '尚未出海遠征的見習冒險者專屬通行證，完成一局遠征即可依積分升級正式船票！'
        };
    }
    if (totalScore < 2200) {
        return {
            id: 'THIRD',
            shortLabel: '🥉 三等艙票',
            title: 'R.M.S. TITANIC · 三等艙船票',
            bannerTitle: '★ WHITE STAR LINE · 3RD CLASS PASSAGE',
            deckCode: 'G-DECK · 3RD',
            stubClass: '3RD CLASS',
            serialNo: 'NO. 3RD-1912',
            bgOuter: '#1f1610',
            bgCard: '#ebd9be',
            borderMain: '#9a3412',
            borderSub: '#b45309',
            headerBg: '#9a3412',
            headerText: '#ffedd5',
            accentText: '#9a3412',
            fieldBg: '#dfcaa8',
            isBoardingEligible: true,
            desc: '總分達 1,200 分！已取得下層甲板三等艙登船資格，可前往碼頭棧橋登船！'
        };
    }
    if (totalScore < 3200) {
        return {
            id: 'SECOND',
            shortLabel: '🥈 二等艙票',
            title: 'R.M.S. TITANIC · 二等艙貴賓票',
            bannerTitle: '★ WHITE STAR LINE · 2ND CLASS PASSAGE',
            deckCode: 'D-DECK · 2ND',
            stubClass: '2ND CLASS',
            serialNo: 'NO. 2ND-1912',
            bgOuter: '#08172e',
            bgCard: '#e2e8f0',
            borderMain: '#1d4ed8',
            borderSub: '#64748b',
            headerBg: '#1e3a8a',
            headerText: '#e0f2fe',
            accentText: '#1e40af',
            fieldBg: '#cbd5e1',
            isBoardingEligible: true,
            desc: '總分達 2,200 分！榮獲遠洋二等艙貴賓船票，享有專屬甲板與餐廳禮遇！'
        };
    }
    return {
        id: 'FIRST',
        shortLabel: '👑 頭等艙票',
        title: 'R.M.S. TITANIC · 頭等艙皇家船票',
        bannerTitle: '♛ WHITE STAR LINE · 1ST CLASS ROYAL PASS',
        deckCode: 'A-DECK · 1ST',
        stubClass: '1ST CLASS',
        serialNo: 'NO. 1ST-1912',
        bgOuter: '#050811',
        bgCard: '#f7ecd5',
        borderMain: '#8b261d',
        borderSub: '#ca8a04',
        headerBg: '#8b261d',
        headerText: '#fde047',
        accentText: '#8b261d',
        fieldBg: '#eedcb8',
        isBoardingEligible: true,
        desc: '總分突破 3,200 分傳奇門檻！獲頒白星航運最高規格 A 甲板頭等艙皇家船票！'
    };
}

// 公會大廳互動設施
const GUILD_STATIONS = [
    {
        id: 'START_COUNTER',
        name: '🧭 遠征報名櫃檯（開始遊戲）',
        x: 210,
        y: 175,
        radius: 62,
        prompt: '已靠近【遠征報名櫃檯】：準備出發挑戰冰海與深海打撈！'
    },
    {
        id: 'NAME_DESK',
        name: '📝 冒險者名冊桌（修改名稱）',
        x: 82,
        y: 315,
        radius: 58,
        prompt: '已靠近【冒險者名冊桌】：可登記或修改你的探險者名稱'
    },
    {
        id: 'LB_BOARD',
        name: '🏆 榮譽英雄榜（查看排名）',
        x: 338,
        y: 315,
        radius: 58,
        prompt: '已靠近【榮譽英雄榜】：查看全球冒險者雲端成績排名'
    }
];

// 碼頭登船大廳互動設施
const DOCK_STATIONS = [
    {
        id: 'BOARDING_GATE',
        name: '🚢 棧橋檢票口（憑船票登船）',
        x: 210,
        y: 225,
        radius: 65,
        prompt: '已抵達【棧橋檢票口】：出示你的船票檢票登船！'
    },
    {
        id: 'TICKET_INSPECT',
        name: '🎫 港口留影牌（檢視／下載船票）',
        x: 335,
        y: 375,
        radius: 56,
        prompt: '已靠近【港口留影牌】：可檢視考評明細或下載保存船票'
    },
    {
        id: 'BACK_TO_GUILD',
        name: '🐎 返回冒險者公會大廳',
        x: 85,
        y: 375,
        radius: 56,
        prompt: '已靠近【公會馬車】：返回冒險者公會大廳再次挑戰'
    }
];

function initLobbyNpcs() {
    state.lobbyNpcs = [
        { name: 'Rose DeWitt', x: 135, y: 245, homeX: 135, homeY: 245, color: '#e11d48', hair: '#9a3412', vx: 0, vy: 0, timer: 1.5, chat: '總分達 3,200 分才能拿到頭等艙皇家票喔！' },
        { name: '史密斯船長', x: 285, y: 235, homeX: 285, homeY: 235, color: '#1e3a8a', hair: '#f8fafc', vx: 0, vy: 0, timer: 2.2, chat: '冰海航道很險惡，撞冰一次會重扣 280 分！' },
        { name: '考古學家巴拉德', x: 145, y: 455, homeX: 145, homeY: 455, color: '#047857', hair: '#78350f', vx: 0, vy: 0, timer: 1.8, chat: '記得別把遇難者皮鞋帶離原址！' }
    ];
}

function syncLobbyPhantomsFromLeaderboard() {
    const base = state.lobbyNpcs.slice(0, 3);
    const topPlayers = cachedLeaderboard.slice(0, 2);
    topPlayers.forEach((p, idx) => {
        base.push({
            name: `★${p.name} (${p.total}分)`,
            x: 265 + idx * 45,
            y: 430 + idx * 35,
            homeX: 270,
            homeY: 445,
            color: idx === 0 ? '#d97706' : '#0284c7',
            hair: '#451a03',
            vx: 0,
            vy: 0,
            timer: 1.2 + idx,
            chat: `我的最高總分是 ${p.total} 分！`
        });
    });
    state.lobbyNpcs = base;
}

const ARCHAEOLOGY_POOL = [
    {
        id: 'diamond',
        name: '海洋之心藍鑽',
        sub: '傳說級深海藍寶石項鍊',
        keepPts: 500,
        keepReason: '成功打撈保存稀世深海藍鑽文物',
        releasePts: 500,
        releaseReason: '【彩蛋：老年蘿絲的抉擇】你親手讓海洋之心重回大西洋懷抱！',
        isEggOnRelease: true,
        lifetime: 10
    },
    {
        id: 'violin',
        name: '樂隊首席小提琴',
        sub: '木製古典弦樂器',
        keepPts: 420,
        keepReason: '成功保存見證最後樂章的歷史樂器',
        releasePts: -70,
        releaseReason: '將珍貴歷史小提琴遺留在海底',
        lifetime: 11
    },
    {
        id: 'door',
        name: '頭等艙雕花木門',
        sub: '胡桃木浮力門板',
        keepPts: 380,
        keepReason: '【彩蛋】經流體力學驗證，這塊門板其實躺得下兩個人！',
        isEggOnKeep: true,
        releasePts: -50,
        releaseReason: '放棄保存具代表性的船艙工藝文物',
        lifetime: 13
    },
    {
        id: 'watch',
        name: '02:20 停擺懷錶',
        sub: '黃銅羅馬字懷錶',
        keepPts: 340,
        keepReason: '保存記錄沉沒時刻的關鍵遺物',
        releasePts: -60,
        releaseReason: '將見證歷史時刻的懷錶放回深海',
        lifetime: 10
    },
    {
        id: 'telegraph',
        name: '黃銅車鐘傳令器',
        sub: '艦橋航速指揮儀',
        keepPts: 300,
        keepReason: '【水下考古】黃銅在厭氧深海抗蝕極佳，適合打撈脫鹽保存',
        releasePts: -40,
        releaseReason: '未帶回艦橋重要航海證物',
        lifetime: 14
    },
    {
        id: 'champagne',
        name: '1907 年份香檳瓶',
        sub: '深海高壓平衡封存酒瓶',
        keepPts: 240,
        keepReason: '【水下考古】內外水壓平衡使軟木塞百年不漏，具研究價值',
        releasePts: -30,
        releaseReason: '將完好保存的歷史藏酒放回海底',
        lifetime: 12
    },
    {
        id: 'plate',
        name: '白星航運金邊瓷盤',
        sub: '釉面完好的頭等艙瓷器',
        keepPts: 200,
        keepReason: '【水下考古】高溫燒製瓷器不受海水侵蝕，可直接建檔典藏',
        releasePts: -20,
        releaseReason: '未帶回保存完好的白星航運瓷器',
        lifetime: 15
    },
    {
        id: 'compass',
        name: '救生艇黃銅羅盤',
        sub: '刻有編號的導航羅盤',
        keepPts: 260,
        keepReason: '保存見證逃生航線的重要航海儀器',
        releasePts: -40,
        releaseReason: '遺漏了關鍵的救生艇導航羅盤',
        lifetime: 11
    },
    {
        id: 'shoes',
        name: '海床成對皮革皮鞋',
        sub: '整齊並排的遇難者遺物',
        keepPts: -220,
        keepReason: '【水下考古】破壞「原址脈絡 (In-Situ Context)」，皮鞋是推斷罹難者長眠位置的關鍵證據！',
        releasePts: 180,
        releaseReason: '【水下考古】遵守《UNESCO水下文化遺產公約》，維持原址脈絡與對逝者的敬意',
        lifetime: 12
    },
    {
        id: 'rusticle',
        name: '微生物鐵鏽柱 (Rusticle)',
        sub: '嗜鐵細菌形成的鐘乳石鏽柱',
        keepPts: -180,
        keepReason: '【水下考古】鐵鏽柱離水即碎成粉末，且是維繫深海微生物生態的棲地！',
        releasePts: 140,
        releaseReason: '【水下考古】正確辨識嗜鐵細菌 (Halomonas titanicae) 結構，留存於海床',
        lifetime: 13
    },
    {
        id: 'wetwood',
        name: '飽水腐朽橡木雕飾',
        sub: '失去纖維素支撐的飽和濕木',
        keepPts: -150,
        keepReason: '【水下考古】飽和濕木若未經多年聚乙二醇(PEG)置換直接打撈，接觸空氣會瞬間乾裂崩解！',
        releasePts: 120,
        releaseReason: '【水下考古】避免無脫水設備下強行打撈濕木導致文物毀損',
        lifetime: 11
    },
    {
        id: 'skeleton',
        name: '罹難者遺骸骨',
        sub: '沉睡於海床的船員白骨',
        keepPts: -350,
        keepReason: '違規打撈人類遺骸，嚴重違反水下文化遺產倫理！',
        releasePts: 180,
        releaseReason: '尊重罹難者安息，將遺骸莊嚴放回海底',
        lifetime: 10
    },
    {
        id: 'subdebris',
        name: '現代碳纖維潛水器殘片',
        sub: '2023 年深海探險遺留的工業碎片',
        keepPts: -140,
        keepReason: '【彩蛋】這是現代深海事故留下的海洋垃圾，並非 1912 年歷史文物！',
        releasePts: 80,
        releaseReason: '辨識出非 1912 年文物，未混入歷史典藏庫',
        lifetime: 14
    },
    {
        id: 'livefish',
        name: '活生生的深海燈籠魚',
        sub: '還在活蹦亂跳的深海生物',
        keepPts: -200,
        keepReason: '強行帶走活體深海生物，違反深海生態保育規範！',
        releasePts: 130,
        releaseReason: '守護深海生態，將活體燈籠魚放歸大海',
        lifetime: 9
    }
];

const ui = {
    leftLbl: document.getElementById('hud-left-lbl'),
    leftVal: document.getElementById('hud-left-val'),
    stageTag: document.getElementById('hud-stage-tag'),
    timer: document.getElementById('hud-timer'),
    rightLbl: document.getElementById('hud-right-lbl'),
    rightVal: document.getElementById('hud-right-val'),
    feedback: document.getElementById('float-feedback'),
    interactPrompt: document.getElementById('interact-prompt'),
    interactText: document.getElementById('interact-text'),
    overlayNameModal: document.getElementById('overlay-name-modal'),
    overlayTutorial: document.getElementById('overlay-tutorial'),
    overlayCuration: document.getElementById('overlay-curation'),
    overlayLb: document.getElementById('overlay-lb'),
    overlayResult: document.getElementById('overlay-result'),
    ctrlLobby: document.getElementById('ctrl-lobby'),
    ctrlAct1: document.getElementById('ctrl-act1'),
    ctrlAct2: document.getElementById('ctrl-act2'),
    knotsLbl: document.getElementById('knots-lbl'),
    btnViewTicket: document.getElementById('btn-view-ticket')
};

let spawnClock = 0;
let fbTimeout = null;

function showFeedback(text, color = '#38bdf8') {
    ui.feedback.textContent = text;
    ui.feedback.style.borderColor = color;
    ui.feedback.classList.remove('hidden');
    if (fbTimeout) clearTimeout(fbTimeout);
    fbTimeout = setTimeout(() => ui.feedback.classList.add('hidden'), 2400);
}

function initStars() {
    state.stars = [];
    for (let i = 0; i < 48; i++) {
        state.stars.push({
            x: Math.floor(Math.random() * canvas.width),
            y: Math.floor(Math.random() * 165),
            size: Math.random() > 0.7 ? 3 : 2
        });
    }
}

// 簽發「未遊玩冒險者通行證」，讓玩家還沒玩過也能預覽並下載專屬冒險者票
function issueStarterAdventurerTicket() {
    const tier = getTicketTier(0, false);
    state.ticketTier = tier;
    state.hasTicket = true;
    ui.btnViewTicket.classList.remove('hidden');

    const dRank = '尚未啟航 · 見習冒險者';
    const sRank = '尚未下潛 · 陸地探險家';
    const dataUrl = generateTitanicBoardingTicket(dRank, sRank, tier);
    state.ticketDataUrl = dataUrl;

    document.getElementById('res-title').textContent = `${state.playerName} 的${tier.title}`;
    document.getElementById('res-driver').textContent = '0';
    document.getElementById('res-driver-rank').textContent = dRank;
    document.getElementById('res-salvage').textContent = '0';
    document.getElementById('res-salvage-rank').textContent = sRank;
    document.getElementById('cert-img').src = dataUrl;

    const auditListEl = document.getElementById('salvage-audit-list');
    if (auditListEl) {
        auditListEl.innerHTML = `<li class="audit-item"><div><strong>🧭 見習冒險者報到禮</strong><span class="audit-reason">${tier.desc}</span></div><span class="audit-pts">0 分</span></li>`;
    }
}

// ==========================================
// 3. 操作教學導覽系統（大廳 / 第一幕 / 第二幕）
// ==========================================
function openTutorial(mode) {
    const badge = document.getElementById('tut-badge');
    const title = document.getElementById('tut-title');
    const body = document.getElementById('tut-body');
    const goBtn = document.getElementById('btn-tut-go');

    if (mode === 'LOBBY') {
        state.phase = 'TUT_LOBBY';
        badge.textContent = 'LOBBY GUIDE · 大廳操作教學';
        title.textContent = '白星冒險者大廳・探索指南';
        body.innerHTML = `
      <div class="tut-card">
        <div class="tut-icon">🎫</div>
        <div>
          <strong>1. 領取【冒險者通行證】並挑戰升級船票</strong>
          <span>報到即贈<b>冒險者票</b>！完成遠征後依總分升級：<b>1,200分</b>三等艙、<b>2,200分</b>二等艙、<b>3,200分</b>頭等艙！</span>
        </div>
      </div>
      <div class="tut-card">
        <div class="tut-icon">🕹️</div>
        <div>
          <strong>2. 自由操控小人在大廳走動與改名</strong>
          <span>電腦用 <b>W A S D / 方向鍵</b>，手機<b>直接點擊地板</b>移動；左側名冊桌可改名、右側英雄榜看全球最高分。</span>
        </div>
      </div>
      <div class="tut-card">
        <div class="tut-icon">🧭</div>
        <div>
          <strong>3. 走到上方櫃檯開啟遠征</strong>
          <span>靠近設施後按 <b>E 鍵</b>（或直接點擊該設施 / 畫面下方「互動」按鈕），到<b>遠征櫃檯</b>即可出發！</span>
        </div>
      </div>
    `;
        goBtn.textContent = '▶ 進入冒險者大廳！';
    } else if (mode === 1) {
        state.phase = 'TUT1';
        badge.textContent = 'STAGE 1 BRIEFING · 高難度操舵 (1/2)';
        title.textContent = '第一幕：冰海夜航閃避教學';
        body.innerHTML = `
      <div class="tut-card">
        <div class="tut-icon">⚠️</div>
        <div>
          <strong>1. 極限冰海航道（撞冰重扣 280 分！）</strong>
          <span>電腦按 <b>A / D</b>（或左右方向鍵）；手機點擊<b>畫面左／右側</b>切換航道。冰山極為密集，擦撞會重扣 <b>280 分</b>！</span>
        </div>
      </div>
      <div class="tut-card">
        <div class="tut-icon">🔥</div>
        <div>
          <strong>2. 搶吃鍋爐火球發動無敵衝刺</strong>
          <span>躲過單座浮冰僅加 25 分，必須積極收集 <b>3 顆火球</b>啟動 4.0 秒無敵衝刺撞碎冰山，才能賺取高分！</span>
        </div>
      </div>
    `;
        goBtn.textContent = '▶ 我學會了，啟動鍋爐出航！';
    } else if (mode === 2) {
        state.phase = 'TUT2';
        badge.textContent = 'STAGE 2 BRIEFING · 考古打撈教學 (2/2)';
        title.textContent = '第二幕：深海探照打撈教學';
        body.innerHTML = `
      <div class="tut-card">
        <div class="tut-icon">🔦</div>
        <div>
          <strong>1. 移動探照燈搜尋海床微光</strong>
          <span>電腦移動滑鼠、手機滑動手指照亮黑暗海床；看到發光目標後<b>直接點擊物品</b>即可發射機械爪打撈！</span>
        </div>
      </div>
      <div class="tut-card">
        <div class="tut-icon">⏳</div>
        <div>
          <strong>2. 注意物品下方的海流倒數條</strong>
          <span>深海強流會迅速掩埋殘骸（每件僅停留 9~15 秒），紅色閃爍代表即將消失，務必搶先抓取！</span>
        </div>
      </div>
      <div class="tut-card">
        <div class="tut-icon">🏛️</div>
        <div>
          <strong>3. 打撈結束後進「清點室」決定去留</strong>
          <span>撈上船後先別急，30 秒結束後你將親自決定每件物品要<b>「保留帶走」</b>或<b>「放回海底」</b>！</span>
        </div>
      </div>
    `;
        goBtn.textContent = '▶ 我學會了，開啟探照燈！';
    }

    ui.overlayTutorial.classList.remove('hidden');
}

document.getElementById('btn-tut-go').addEventListener('click', () => {
    ui.overlayTutorial.classList.add('hidden');
    if (state.phase === 'TUT_LOBBY') {
        enterGuildLobby();
    } else if (state.phase === 'TUT1') {
        beginAct1Gameplay();
    } else if (state.phase === 'TUT2') {
        beginAct2Gameplay();
    }
});

// ==========================================
// 4. 雙大廳切換與小人自由走動／互動邏輯
// ==========================================
function enterGuildLobby() {
    state.phase = 'LOBBY_GUILD';
    state.avatar.x = 210;
    state.avatar.y = 420;
    state.avatar.targetX = null;
    state.avatar.targetY = null;
    state.avatar.pendingAction = null;
    state.nearbyStation = null;

    ui.ctrlLobby.classList.remove('hidden');
    ui.ctrlAct1.classList.add('hidden');
    ui.ctrlAct2.classList.add('hidden');
    document.getElementById('lobby-footer-hint').textContent =
        '🕹️ WASD/方向鍵 或 點擊地板走動 · 點右上角「🎫 船票」可隨時查看下載';

    updateLobbyHUD();
}

function enterDockLobby() {
    state.phase = 'LOBBY_DOCK';
    state.boardedShip = false;
    state.shipDepartOffset = 0;
    state.avatar.x = 210;
    state.avatar.y = 465;
    state.avatar.targetX = null;
    state.avatar.targetY = null;
    state.avatar.pendingAction = null;
    state.nearbyStation = null;

    ui.overlayResult.classList.add('hidden');
    ui.ctrlLobby.classList.remove('hidden');
    ui.ctrlAct1.classList.add('hidden');
    ui.ctrlAct2.classList.add('hidden');
    document.getElementById('lobby-footer-hint').textContent =
        '🚢 歡迎來到南安普敦碼頭！走到上方【棧橋檢票口】驗票！';

    updateLobbyHUD();
    showFeedback(`🎫 已抵達南安普敦碼頭！目前持有【${state.ticketTier.shortLabel}】`, '#fbbf24');
}

function updateLobbyHUD() {
    ui.leftLbl.textContent = '冒險者';
    ui.leftVal.textContent = state.playerName;
    ui.rightLbl.textContent = '持有船票';
    ui.rightVal.textContent = state.ticketTier ? state.ticketTier.shortLabel : '🧭 冒險者票';

    if (state.phase === 'LOBBY_GUILD') {
        ui.stageTag.textContent = 'WHITE STAR · 冒險者公會';
        ui.timer.textContent = 'GUILD';
    } else if (state.phase === 'LOBBY_DOCK') {
        ui.stageTag.textContent = 'SOUTHAMPTON · 登船碼頭';
        ui.timer.textContent = state.boardedShip ? 'SAILING' : 'DOCK';
    }
}

function updateLobby(dt) {
    const isGuild = state.phase === 'LOBBY_GUILD';
    const av = state.avatar;
    const speed = 155;
    let vx = 0;
    let vy = 0;

    if (ui.overlayNameModal.classList.contains('hidden')) {
        if (state.keysPressed['w'] || state.keysPressed['arrowup']) vy -= 1;
        if (state.keysPressed['s'] || state.keysPressed['arrowdown']) vy += 1;
        if (state.keysPressed['a'] || state.keysPressed['arrowleft']) vx -= 1;
        if (state.keysPressed['d'] || state.keysPressed['arrowright']) vx += 1;
    }

    if (vx !== 0 || vy !== 0) {
        av.targetX = null;
        av.targetY = null;
        av.pendingAction = null;
        const len = Math.hypot(vx, vy);
        av.x += (vx / len) * speed * dt;
        av.y += (vy / len) * speed * dt;
        av.stepFrame += dt * 10;
        if (Math.abs(vx) > Math.abs(vy)) av.dir = vx > 0 ? 'right' : 'left';
        else av.dir = vy > 0 ? 'down' : 'up';
    } else if (av.targetX !== null && av.targetY !== null) {
        const dx = av.targetX - av.x;
        const dy = av.targetY - av.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 4) {
            av.x += (dx / dist) * speed * dt;
            av.y += (dy / dist) * speed * dt;
            av.stepFrame += dt * 10;
            if (Math.abs(dx) > Math.abs(dy)) av.dir = dx > 0 ? 'right' : 'left';
            else av.dir = dy > 0 ? 'down' : 'up';
        } else {
            av.targetX = null;
            av.targetY = null;
            if (av.pendingAction) {
                const act = av.pendingAction;
                av.pendingAction = null;
                triggerStationAction(act);
            }
        }
    }

    const minY = isGuild ? 195 : 235;
    const maxY = 535;
    av.x = Math.max(36, Math.min(canvas.width - 36, av.x));
    av.y = Math.max(minY, Math.min(maxY, av.y));

    if (isGuild) {
        state.lobbyNpcs.forEach(npc => {
            npc.timer -= dt;
            if (npc.timer <= 0) {
                npc.timer = 1.6 + Math.random() * 2.4;
                if (Math.random() < 0.55) {
                    const ang = Math.random() * Math.PI * 2;
                    npc.vx = Math.cos(ang) * 32;
                    npc.vy = Math.sin(ang) * 32;
                } else {
                    npc.vx = 0;
                    npc.vy = 0;
                }
            }
            npc.x += npc.vx * dt;
            npc.y += npc.vy * dt;
            if (Math.hypot(npc.x - npc.homeX, npc.y - npc.homeY) > 42) {
                npc.vx *= -1;
                npc.vy *= -1;
            }
        });
    }

    if (!isGuild && state.boardedShip) {
        state.shipDepartOffset += 22 * dt;
        if (Math.random() < 0.14) {
            const colors = ['#fde047', '#38bdf8', '#f43f5e', '#34d399'];
            spawnBurst(
                70 + Math.random() * 280,
                45 + Math.random() * 75,
                colors[Math.floor(Math.random() * colors.length)],
                16
            );
        }
    }

    const stations = isGuild ? GUILD_STATIONS : DOCK_STATIONS;
    let found = null;
    for (const st of stations) {
        if (Math.hypot(av.x - st.x, av.y - st.y) <= st.radius) {
            found = st;
            break;
        }
    }
    state.nearbyStation = found;

    if (found && ui.overlayNameModal.classList.contains('hidden') && ui.overlayLb.classList.contains('hidden')) {
        ui.interactText.textContent = found.prompt;
        ui.interactPrompt.classList.remove('hidden');
    } else {
        ui.interactPrompt.classList.add('hidden');
    }
}

function triggerStationAction(stationId) {
    playTone(520, 'square', 0.08, 0.07);

    if (stationId === 'START_COUNTER') {
        openTutorial(1);
    } else if (stationId === 'NAME_DESK') {
        const input = document.getElementById('lobby-name-input');
        input.value = state.playerName;
        ui.overlayNameModal.classList.remove('hidden');
        setTimeout(() => input.focus(), 50);
    } else if (stationId === 'LB_BOARD') {
        loadLeaderboard();
        ui.overlayLb.classList.remove('hidden');
    } else if (stationId === 'BOARDING_GATE') {
        if (!state.ticketTier || !state.ticketTier.isBoardingEligible) {
            showFeedback('⚠️ 檢票員：「你目前持有的是【冒險者通行證】，總分需滿 1,200 分取得三等艙以上船票才能登船喔！」', '#ef4444');
            return;
        }
        if (state.boardedShip) {
            showFeedback('🚢 鐵達尼號已鳴笛啟航，正駛向紐約！', '#fde047');
            return;
        }
        state.boardedShip = true;
        sfxShipHorn();
        sfxBoost();
        updateLobbyHUD();
        showFeedback(
            `🎉 檢票通過！歡迎持有【${state.ticketTier.shortLabel}】的貴賓【${state.playerName}】登船啟航！`,
            '#fde047'
        );
    } else if (stationId === 'TICKET_INSPECT') {
        if (state.hasTicket) {
            ui.overlayResult.classList.remove('hidden');
        } else {
            showFeedback('尚未取得船票！', '#94a3b8');
        }
    } else if (stationId === 'BACK_TO_GUILD') {
        enterGuildLobby();
        showFeedback('🐎 已搭乘馬車返回白星冒險者公會大廳！', '#38bdf8');
    }
}

document.getElementById('btn-save-lobby-name').addEventListener('click', () => {
    const val = document.getElementById('lobby-name-input').value.trim();
    state.playerName = val || 'Jack Dawson';
    localStorage.setItem('titanic_player_name', state.playerName);
    ui.overlayNameModal.classList.add('hidden');
    if (!state.hasPlayed) {
        issueStarterAdventurerTicket();
    }
    updateLobbyHUD();
    sfxPickup();
    showFeedback(`📝 名冊登記完成！已更新【${state.playerName}】的專屬通行證`, '#10b981');
});

document.getElementById('btn-cancel-lobby-name').addEventListener('click', () => {
    ui.overlayNameModal.classList.add('hidden');
});

document.getElementById('btn-interact-now').addEventListener('click', () => {
    if (state.nearbyStation) {
        triggerStationAction(state.nearbyStation.id);
    }
});

// ==========================================
// 5. 像素小人與雙大廳場景繪製
// ==========================================
function drawMiniExplorer(x, y, name, outfitColor = '#f59e0b', hairColor = '#451a03', stepFrame = 0, isPlayer = false) {
    const bob = Math.abs(Math.sin(stepFrame)) * 3;
    const px = Math.round(x);
    const py = Math.round(y - bob);

    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.fillRect(px - 10, Math.round(y) + 10, 20, 5);

    const legShift = Math.sin(stepFrame) * 3;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(px - 7, py + 4 + legShift, 5, 7);
    ctx.fillRect(px + 2, py + 4 - legShift, 5, 7);

    ctx.fillStyle = outfitColor;
    ctx.fillRect(px - 9, py - 8, 18, 13);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(px - 3, py - 7, 6, 6);

    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(px - 7, py - 20, 14, 12);

    ctx.fillStyle = hairColor;
    ctx.fillRect(px - 8, py - 23, 16, 5);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(px - 4, py - 15, 2, 2);
    ctx.fillRect(px + 2, py - 15, 2, 2);

    if (isPlayer) {
        ctx.fillStyle = '#fde047';
        ctx.fillRect(px - 2, py - 42, 4, 4);
        ctx.fillRect(px - 4, py - 44, 8, 2);
    }

    ctx.font = 'bold 11px DotGothic16, monospace';
    ctx.textAlign = 'center';
    const textW = ctx.measureText(name).width + 8;
    ctx.fillStyle = isPlayer ? 'rgba(15, 23, 42, 0.88)' : 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(px - textW / 2, py - 37, textW, 14);
    ctx.fillStyle = isPlayer ? '#fde047' : '#cbd5e1';
    ctx.fillText(name, px, py - 26);

    ctx.restore();
}

function drawGuildLobby() {
    ctx.fillStyle = '#1e1b18';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let fy = 155; fy < canvas.height; fy += 32) {
        ctx.fillStyle = (fy / 32) % 2 === 0 ? '#292524' : '#1c1917';
        ctx.fillRect(16, fy, canvas.width - 32, 32);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(16, fy, canvas.width - 32, 2);
    }

    ctx.fillStyle = '#7f1d1d';
    ctx.fillRect(172, 165, 76, 390);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.strokeRect(174, 165, 72, 390);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, 155);
    ctx.fillStyle = '#451a03';
    ctx.fillRect(0, 125, canvas.width, 30);

    [65, 355].forEach(lx => {
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(lx - 6, 65, 12, 16);
        ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
        ctx.beginPath();
        ctx.arc(lx, 73, 28, 0, Math.PI * 2);
        ctx.fill();
    });

    ctx.fillStyle = '#78350f';
    ctx.fillRect(110, 44, 200, 34);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(110, 44, 200, 34);
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 14px DotGothic16, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('★ WHITE STAR GUILD ★', 210, 66);

    ctx.fillStyle = '#78350f';
    ctx.fillRect(140, 138, 140, 34);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(140, 138, 140, 34);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px DotGothic16, monospace';
    ctx.fillText('🧭 遠征報名櫃檯', 210, 160);

    drawMiniExplorer(210, 130, '櫃檯領航員', '#0284c7', '#1e293b', 0, false);

    ctx.fillStyle = '#451a03';
    ctx.fillRect(42, 280, 76, 48);
    ctx.strokeStyle = '#f59e0b';
    ctx.strokeRect(42, 280, 76, 48);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(62, 290, 36, 24);
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 11.5px DotGothic16, monospace';
    ctx.fillText('📝 改名登記', 80, 342);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(302, 275, 76, 54);
    ctx.strokeStyle = '#38bdf8';
    ctx.strokeRect(302, 275, 76, 54);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(314, 285, 52, 8);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(314, 299, 44, 6);
    ctx.fillRect(314, 311, 38, 6);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('🏆 英雄排行榜', 340, 342);

    const actors = [
        ...state.lobbyNpcs.map(n => ({ ...n, isPlayer: false })),
        {
            name: state.playerName,
            x: state.avatar.x,
            y: state.avatar.y,
            color: '#d97706',
            hair: '#78350f',
            stepFrame: state.avatar.stepFrame,
            isPlayer: true
        }
    ].sort((a, b) => a.y - b.y);

    actors.forEach(a => {
        drawMiniExplorer(a.x, a.y, a.name, a.color, a.hair, a.stepFrame || 0, a.isPlayer);
    });

    if (state.avatar.targetX !== null) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.strokeRect(state.avatar.targetX - 8, state.avatar.targetY - 8, 16, 16);
    }
}

function drawDockLobby() {
    ctx.fillStyle = '#040d1a';
    ctx.fillRect(0, 0, canvas.width, 195);

    state.stars.forEach(s => {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(s.x, s.y * 0.7, s.size, s.size);
    });

    ctx.fillStyle = '#082f49';
    ctx.fillRect(0, 125, canvas.width, 80);

    const shipX = 210 + state.shipDepartOffset;
    ctx.save();
    ctx.translate(Math.round(shipX), 132);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-145, -18, 290, 34);
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(-145, 12, 290, 6);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(-125, -32, 250, 14);
    [-85, -35, 15, 65].forEach(fx => {
        ctx.fillStyle = '#d97706';
        ctx.fillRect(fx, -56, 18, 24);
        ctx.fillStyle = '#020617';
        ctx.fillRect(fx, -56, 18, 6);
    });
    ctx.fillStyle = '#fde047';
    for (let wx = -115; wx <= 110; wx += 14) {
        ctx.fillRect(wx, -26, 6, 4);
        ctx.fillRect(wx, -10, 6, 4);
    }
    ctx.restore();

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 200, canvas.width, canvas.height - 200);
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 200, canvas.width, 10);

    ctx.fillStyle = '#881337';
    ctx.fillRect(172, 200, 76, 355);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(174, 200, 72, 355);

    ctx.fillStyle = '#78350f';
    ctx.fillRect(150, 205, 120, 24);
    ctx.strokeStyle = '#fde047';
    ctx.strokeRect(150, 205, 120, 24);
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 12px DotGothic16, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('🚢 遠洋棧橋檢票口', 210, 221);
    drawMiniExplorer(252, 228, '白星檢票員', '#1e3a8a', '#f8fafc', 0, false);

    ctx.fillStyle = '#451a03';
    ctx.fillRect(42, 345, 76, 44);
    ctx.strokeStyle = '#f59e0b';
    ctx.strokeRect(42, 345, 76, 44);
    ctx.fillStyle = '#fde047';
    ctx.fillText('🐎 返回公會大廳', 80, 405);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(302, 345, 76, 44);
    ctx.strokeStyle = '#38bdf8';
    ctx.strokeRect(302, 345, 76, 44);
    ctx.fillStyle = '#38bdf8';
    ctx.fillText('🎫 檢視下載船票', 340, 405);

    if (!state.boardedShip) {
        drawMiniExplorer(
            state.avatar.x,
            state.avatar.y,
            state.playerName,
            '#d97706',
            '#78350f',
            state.avatar.stepFrame,
            true
        );
    } else {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.fillRect(35, 275, 350, 82);
        ctx.strokeRect(35, 275, 350, 82);
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 16px DotGothic16, monospace';
        ctx.fillText(`🚢 ${state.ticketTier.stubClass} 貴賓 ${state.playerName} 已登船！`, 210, 308);
        ctx.fillStyle = '#38bdf8';
        ctx.font = '12.5px DotGothic16, monospace';
        ctx.fillText('R.M.S. TITANIC 正駛向紐約港 · 祝您航程愉快', 210, 336);
    }

    if (state.avatar.targetX !== null && !state.boardedShip) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.strokeRect(state.avatar.targetX - 8, state.avatar.targetY - 8, 16, 16);
    }
}

// ==========================================
// 6. 第一幕：60秒高難度冰海夜航（提高難度與控分平衡）
// ==========================================
function beginAct1Gameplay() {
    state.phase = 'ACT1';
    state.act1Time = 60;
    state.driverScore = 0;
    state.maxKnots = 23.0;
    state.lane = 1;
    state.shipX = LANES[1];
    state.shipY = 485;
    state.shipTilt = 0;
    state.fireballs = 0;
    state.boostTimer = 0;
    state.hitCooldown = 0;
    state.obstacles = [];
    state.megaWall = null;
    state.particles = [];
    state.salvagedBag = [];
    state.auditLogs = [];
    state.unlockedTitleEgg = null;
    spawnClock = 0;

    ui.interactPrompt.classList.add('hidden');
    ui.ctrlLobby.classList.add('hidden');
    ui.ctrlAct1.classList.remove('hidden');
    ui.ctrlAct2.classList.add('hidden');

    ui.stageTag.textContent = 'STAGE 1 · 1912 極限冰海';
    ui.leftLbl.textContent = '駕駛積分';
    ui.rightLbl.textContent = '鍋爐火球';
    updateHUD();
}

function shiftLane(dir) {
    if (state.phase !== 'ACT1') return;
    state.lane = Math.max(0, Math.min(2, state.lane + dir));
    playTone(260, 'triangle', 0.05, 0.04);
}

function updateAct1(dt) {
    state.act1Time -= dt;
    if (state.hitCooldown > 0) state.hitCooldown -= dt;

    const elapsed = 60 - state.act1Time;
    const baseSpeed = 365 + elapsed * 3.8;

    if (state.boostTimer > 0) {
        state.boostTimer -= dt;
        if (state.boostTimer <= 0) {
            state.hitCooldown = 0.5;
        }
        state.maxKnots = Math.max(state.maxKnots, 30.2);
        ui.knotsLbl.textContent = '🔥 30.2 節極速！';
    } else {
        const k = (23.0 + elapsed * 0.11).toFixed(1);
        state.maxKnots = Math.max(state.maxKnots, parseFloat(k));
        ui.knotsLbl.textContent = `${k} 節`;
    }

    state.shipX += (LANES[state.lane] - state.shipX) * 0.28;
    const speed = state.boostTimer > 0 ? 500 : baseSpeed;

    if (state.act1Time <= 3.0 && !state.megaWall) {
        state.boostTimer = 0;
        state.megaWall = { y: 150, hit: false };
    }

    if (!state.megaWall) {
        spawnClock -= dt;
        if (spawnClock <= 0) {
            const safeLane = Math.floor(Math.random() * 3);
            const isDoubleIceWave = elapsed > 4 && Math.random() < Math.min(0.82, 0.42 + elapsed * 0.008);

            if (isDoubleIceWave) {
                [0, 1, 2].forEach(l => {
                    if (l !== safeLane) {
                        state.obstacles.push({ x: LANES[l], y: 165, kind: 'ICE', broken: false, vx: 0, vy: 0 });
                    } else if (Math.random() < 0.26) {
                        const bonus = Math.random() < 0.48 ? 'FIRE' : 'WATCH';
                        state.obstacles.push({ x: LANES[l], y: 165, kind: bonus, broken: false, vx: 0, vy: 0 });
                    }
                });
            } else {
                const lane = Math.floor(Math.random() * 3);
                const r = Math.random();
                const kind = r < 0.14 ? 'FIRE' : r < 0.26 ? 'WATCH' : 'ICE';
                state.obstacles.push({ x: LANES[lane], y: 165, kind, broken: false, vx: 0, vy: 0 });
            }

            spawnClock = Math.max(0.33, 0.56 - elapsed * 0.0042);
        }
    }

    for (let i = state.obstacles.length - 1; i >= 0; i--) {
        const o = state.obstacles[i];
        if (o.broken) {
            o.x += o.vx;
            o.y += o.vy;
            o.vy += 0.4;
            if (o.y > 620) state.obstacles.splice(i, 1);
            continue;
        }

        o.y += speed * dt;

        if (Math.abs(o.y - state.shipY) < 42 && Math.abs(o.x - state.shipX) < 35) {
            if (o.kind === 'WATCH') {
                state.driverScore += 110;
                sfxPickup();
                spawnBurst(o.x, o.y, '#fde047', 10);
                state.obstacles.splice(i, 1);
            } else if (o.kind === 'FIRE') {
                state.driverScore += 80;
                state.fireballs++;
                sfxPickup();
                spawnBurst(o.x, o.y, '#fb923c', 12);
                if (state.fireballs >= 3) {
                    state.fireballs = 0;
                    state.boostTimer = 4.0;
                    state.driverScore += 200;
                    sfxBoost();
                    showFeedback('🔥 鍋爐全開！4.0 秒無敵衝刺撞碎冰山！', '#f59e0b');
                }
                state.obstacles.splice(i, 1);
            } else if (o.kind === 'ICE') {
                if (state.boostTimer > 0) {
                    o.broken = true;
                    o.vx = (Math.random() - 0.5) * 15;
                    o.vy = -9;
                    state.driverScore += 160;
                    state.shake = 7;
                    playTone(220, 'square', 0.08, 0.08);
                    spawnBurst(o.x, o.y, '#e0f2fe', 14);
                } else {
                    state.driverScore = Math.max(0, state.driverScore - 280);
                    state.hitCooldown = 0.45;
                    state.shake = 18;
                    sfxCrash();
                    spawnBurst(o.x, o.y, '#bae6fd', 14);
                    showFeedback('💥 猛烈撞擊浮冰！船體重創 (-280 分)', '#ef4444');
                    state.obstacles.splice(i, 1);
                }
            }
        } else if (o.y > 620) {
            if (o.kind === 'ICE') state.driverScore += 25;
            state.obstacles.splice(i, 1);
        }
    }

    if (state.megaWall) {
        state.megaWall.y += 160 * dt;
        if (state.megaWall.y >= state.shipY - 58 && !state.megaWall.hit) {
            state.megaWall.hit = true;
            state.shake = 24;
            sfxCrash();
            spawnBurst(state.shipX, state.shipY - 50, '#ffffff', 30);
            state.phase = 'SINKING';
            state.sinkTimer = 0;
            ui.ctrlAct1.classList.add('hidden');
            ui.stageTag.textContent = 'CQD · SOS · 41°43′N';
            ui.timer.textContent = '1912';
        }
    }

    updateHUD();
}

function spawnBurst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
        state.particles.push({
            x,
            y,
            vx: (Math.random() - 0.5) * 8,
            vy: (Math.random() - 0.8) * 8,
            life: 1,
            color
        });
    }
}

// ==========================================
// 7. 沉船轉場與第二幕打撈
// ==========================================
function updateSinking(dt) {
    state.sinkTimer += dt;

    if (state.sinkTimer < 4.6) {
        state.shipTilt = Math.min(0.45, state.sinkTimer * 0.11);
        state.shipY += 15 * dt;
        if (Math.random() < 0.4) {
            spawnBurst(state.shipX + (Math.random() - 0.5) * 30, state.shipY, '#e0f2fe', 1);
        }
    } else {
        const p = Math.min(1, (state.sinkTimer - 4.6) / 2.2);
        state.depthMeters = Math.floor(p * 3800);
    }

    if (state.sinkTimer >= 6.8) {
        openTutorial(2);
    }
}

function beginAct2Gameplay() {
    state.phase = 'ACT2';
    state.act2Time = 30;
    state.salvageScore = 0;
    state.grapple = null;
    state.salvagedBag = [];

    ui.stageTag.textContent = 'STAGE 2 · 深海 3,800m 搶救';
    ui.leftLbl.textContent = '已撈件數';
    ui.rightLbl.textContent = '海床剩餘';
    ui.ctrlAct2.classList.remove('hidden');

    const spots = [
        { x: 65, y: 195 }, { x: 165, y: 190 }, { x: 265, y: 200 }, { x: 355, y: 195 },
        { x: 95, y: 275 }, { x: 210, y: 265 }, { x: 325, y: 280 },
        { x: 65, y: 365 }, { x: 175, y: 355 }, { x: 280, y: 370 }, { x: 360, y: 360 },
        { x: 95, y: 465 }, { x: 215, y: 475 }, { x: 335, y: 465 }
    ];

    const shuffled = [...ARCHAEOLOGY_POOL].sort(() => Math.random() - 0.5);

    state.seaItems = shuffled.map((tpl, idx) => {
        const spawnDelay = (idx % 5) * 2.4;
        return {
            ...tpl,
            x: spots[idx].x,
            y: spots[idx].y,
            vx: tpl.id === 'livefish' ? 58 : 0,
            spawnDelay,
            maxLife: tpl.lifetime,
            lifeLeft: tpl.lifetime,
            gone: false
        };
    });

    updateHUD();
}

function updateAct2(dt) {
    state.act2Time -= dt;

    state.seaItems.forEach(item => {
        if (item.gone) return;

        if (item.spawnDelay > 0) {
            item.spawnDelay -= dt;
            return;
        }

        item.lifeLeft -= dt;
        if (item.lifeLeft <= 0) {
            item.gone = true;
            return;
        }

        if (item.id === 'livefish') {
            item.x += item.vx * dt;
            if (item.x < 40 || item.x > canvas.width - 40) {
                item.vx *= -1;
            }
        }
    });

    if (state.grapple) {
        state.grapple.progress += dt * 4.0;
        if (state.grapple.progress >= 1) {
            const target = state.grapple.item;
            if (!target.gone) {
                target.gone = true;
                state.salvagedBag.push({ ...target, keep: true });
                sfxSonarGrab();
                showFeedback(`🪝 已打撈上船：${target.name}`, '#38bdf8');
            }
            state.grapple = null;
            updateHUD();
        }
    }

    const remaining = state.seaItems.filter(i => !i.gone).length;
    if (state.act2Time <= 0 || (remaining === 0 && !state.grapple)) {
        openCurationPhase();
        return;
    }

    updateHUD();
}

function tryGrabAt(x, y) {
    if (state.phase !== 'ACT2' || state.grapple) return;

    for (const item of state.seaItems) {
        if (item.gone || item.spawnDelay > 0) continue;
        const dClick = Math.hypot(x - item.x, y - item.y);
        const dSpot = Math.hypot(state.spotX - item.x, state.spotY - item.y);
        if (dClick <= 42 && dSpot <= 125) {
            state.grapple = { item, progress: 0 };
            break;
        }
    }
}

function updateHUD() {
    if (state.phase === 'ACT1') {
        ui.leftVal.textContent = state.driverScore;
        ui.timer.textContent = `${Math.max(0, Math.ceil(state.act1Time))}s`;
        ui.rightVal.textContent = state.boostTimer > 0 ? '🔥衝刺中' : `${state.fireballs} / 3`;
    } else if (state.phase === 'ACT2') {
        const activeCount = state.seaItems.filter(i => !i.gone && i.spawnDelay <= 0).length;
        ui.leftVal.textContent = `${state.salvagedBag.length} 件`;
        ui.timer.textContent = `${Math.max(0, Math.ceil(state.act2Time))}s`;
        ui.rightVal.textContent = `${activeCount} 件`;
    }
}

// ==========================================
// 8. 清點室與船票結算
// ==========================================
function openCurationPhase() {
    state.phase = 'CURATION';
    ui.ctrlAct2.classList.add('hidden');
    ui.feedback.classList.add('hidden');

    const listEl = document.getElementById('curation-list');
    listEl.innerHTML = '';

    if (state.salvagedBag.length === 0) {
        listEl.innerHTML = '<div class="empty-salvage-msg">本次探照時間內未打撈到任何物品，深海保持了完全的靜謐。</div>';
    } else {
        state.salvagedBag.forEach(item => {
            const row = document.createElement('div');
            row.className = `cur-row ${item.keep ? 'keep' : 'release'}`;
            row.innerHTML = `
        <div class="cur-left">
          <canvas class="cur-mini-canvas" width="46" height="46"></canvas>
          <div>
            <span class="cur-name">${item.name}</span>
            <span class="cur-hint">${item.sub}</span>
          </div>
        </div>
        <div class="cur-toggle-pill">${item.keep ? '📦 保留帶走' : '🌊 放回海底'}</div>
      `;

            const miniCanvas = row.querySelector('canvas');
            const mCtx = miniCanvas.getContext('2d');
            drawPixelIcon(mCtx, item.id, 23, 23, 1.15);

            row.addEventListener('click', () => {
                playTone(420, 'square', 0.05, 0.04);
                item.keep = !item.keep;
                row.className = `cur-row ${item.keep ? 'keep' : 'release'}`;
                row.querySelector('.cur-toggle-pill').textContent = item.keep ? '📦 保留帶走' : '🌊 放回海底';
            });

            listEl.appendChild(row);
        });
    }

    ui.overlayCuration.classList.remove('hidden');
}

function confirmCurationAndFinish() {
    ui.overlayCuration.classList.add('hidden');

    let score = 0;
    state.auditLogs = [];
    const keptIds = new Set();

    state.salvagedBag.forEach(item => {
        const delta = item.keep ? item.keepPts : item.releasePts;
        const reason = item.keep ? item.keepReason : item.releaseReason;
        const actionLabel = item.keep ? '保留帶走' : '放回海底';
        const isEgg = (item.keep && item.isEggOnKeep) || (!item.keep && item.isEggOnRelease);

        if (item.keep) keptIds.add(item.id);
        score += delta;

        state.auditLogs.push({
            name: item.name,
            action: actionLabel,
            delta,
            reason,
            isEgg
        });
    });

    if (keptIds.has('violin') && keptIds.has('watch')) {
        score += 300;
        state.unlockedTitleEgg = '永恆樂章守護者';
        state.auditLogs.push({
            name: '隱藏套組彩蛋：最後的樂章',
            action: '組合達成',
            delta: 300,
            reason: '同時保存小提琴與 02:20 懷錶，重現樂隊演奏至最後一刻的傳奇！',
            isEgg: true
        });
    } else if (state.salvagedBag.some(i => i.id === 'diamond' && !i.keep)) {
        state.unlockedTitleEgg = '深海浪漫傳說見證者';
    }

    state.salvageScore = Math.max(0, score);
    sfxBoost();
    finishGame();
}

function getDriverRank(s) {
    if (s >= 1800) return 'S 級 · 白星傳奇船長';
    if (s >= 1100) return 'A 級 · 大西洋王牌舵手';
    if (s >= 550) return 'B 級 · 遠洋首席領航員';
    return 'C 級 · 冰海見習舵手';
}

function getSalvageRank(s) {
    if (state.unlockedTitleEgg) return state.unlockedTitleEgg;
    if (s >= 1800) return 'S 級 · 水下考古首席總監';
    if (s >= 1100) return 'A 級 · 皇家博物院打撈官';
    if (s >= 500) return 'B 級 · 深海遺址探勘員';
    return 'C 級 · 淺海見習打撈手';
}

function renderAuditReport(tier) {
    const auditListEl = document.getElementById('salvage-audit-list');
    const tierBannerHtml = `<li class="audit-item ${tier.isBoardingEligible ? 'bonus' : 'penalty'}"><div><strong>${tier.shortLabel} · 船票等級判定（總分 ${state.driverScore + state.salvageScore} 分）</strong><span class="audit-reason">${tier.desc}</span></div><span class="audit-pts">${tier.stubClass}</span></li>`;

    if (state.auditLogs.length === 0) {
        auditListEl.innerHTML =
            tierBannerHtml +
            '<li class="audit-item"><div><strong>未打撈任何海底物品</strong><span class="audit-reason">本次航程無任何保存或放回紀錄（0 分）</span></div><span class="audit-pts">0 分</span></li>';
        return;
    }

    const sortedLogs = [...state.auditLogs].sort((a, b) => a.delta - b.delta);

    auditListEl.innerHTML =
        tierBannerHtml +
        sortedLogs
            .map(log => {
                const isPenalty = log.delta < 0;
                const ptsText = log.delta > 0 ? `+${log.delta} 分` : `${log.delta} 分`;
                const tag = log.isEgg ? '✨ 彩蛋' : isPenalty ? '⚠️ 扣分' : '✅ 加分';
                const cls = log.isEgg ? 'egg' : isPenalty ? 'penalty' : 'bonus';
                return `
        <li class="audit-item ${cls}">
          <div>
            <strong>${tag} · ${log.name}（${log.action}）</strong>
            <span class="audit-reason">${log.reason}</span>
          </div>
          <span class="audit-pts">${ptsText}</span>
        </li>
      `;
            })
            .join('');
}

function finishGame() {
    state.phase = 'RESULT';
    state.hasPlayed = true;
    state.hasTicket = true;
    ui.btnViewTicket.classList.remove('hidden');

    const totalScore = state.driverScore + state.salvageScore;
    const tier = getTicketTier(totalScore, true);
    state.ticketTier = tier;

    const dRank = getDriverRank(state.driverScore);
    const sRank = getSalvageRank(state.salvageScore);

    document.getElementById('res-title').textContent = `${state.playerName} 的${tier.title}`;
    document.getElementById('res-driver').textContent = state.driverScore;
    document.getElementById('res-driver-rank').textContent = dRank;
    document.getElementById('res-salvage').textContent = state.salvageScore;
    document.getElementById('res-salvage-rank').textContent = sRank;

    renderAuditReport(tier);

    const dataUrl = generateTitanicBoardingTicket(dRank, sRank, tier);
    state.ticketDataUrl = dataUrl;
    document.getElementById('cert-img').src = dataUrl;
    ui.overlayResult.classList.remove('hidden');

    saveRecord({
        name: state.playerName,
        driverScore: state.driverScore,
        salvageScore: state.salvageScore,
        total: totalScore
    });
}

// ==========================================
// 9. 像素圖示與四級專屬登船票繪圖引擎
// ==========================================
function drawPixelJackAndRose(cx, cy) {
    ctx.save();
    ctx.translate(Math.round(cx), Math.round(cy));

    ctx.fillStyle = '#7c2d12';
    ctx.fillRect(-34, -34, 68, 68);
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(-30, -30, 60, 44);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(-26, -24, 52, 26);

    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(-32, 6, 64, 6);
    ctx.fillRect(-34, 10, 14, 6);
    ctx.fillRect(20, 10, 14, 6);

    ctx.fillStyle = '#78350f';
    ctx.fillRect(-16, -24, 14, 10);
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(-14, -15, 11, 11);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(-18, -4, 16, 30);

    ctx.fillStyle = '#9a3412';
    ctx.fillRect(-2, -22, 16, 14);
    ctx.fillStyle = '#ffedd5';
    ctx.fillRect(0, -14, 12, 11);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-2, -3, 18, 29);

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.strokeRect(-34, -34, 68, 68);
    ctx.restore();
}

function drawPixelTitanic(targetCtx, x, y, tiltRad = 0, boosting = false, scale = 1) {
    targetCtx.save();
    targetCtx.translate(Math.round(x), Math.round(y));
    targetCtx.scale(scale, scale);
    targetCtx.rotate(tiltRad);

    if (targetCtx === ctx && state.hitCooldown > 0 && Math.floor(Date.now() / 65) % 2 === 0) {
        targetCtx.globalAlpha = 0.45;
    }

    if (boosting) {
        targetCtx.fillStyle = 'rgba(249, 115, 22, 0.38)';
        targetCtx.fillRect(-30, -56, 60, 116);
    }

    targetCtx.fillStyle = 'rgba(224, 242, 254, 0.3)';
    targetCtx.fillRect(-14, 48, 28, 24);
    targetCtx.fillRect(-20, 72, 40, 18);

    targetCtx.fillStyle = '#0f172a';
    targetCtx.fillRect(-18, -28, 36, 76);
    targetCtx.fillRect(-14, -40, 28, 12);
    targetCtx.fillRect(-8, -50, 16, 10);
    targetCtx.fillRect(-4, -58, 8, 8);

    targetCtx.fillStyle = '#fbbf24';
    targetCtx.fillRect(-18, -28, 2, 76);
    targetCtx.fillRect(16, -28, 2, 76);

    targetCtx.fillStyle = '#b45309';
    targetCtx.fillRect(-12, -32, 24, 72);
    targetCtx.fillStyle = '#f8fafc';
    targetCtx.fillRect(-8, -24, 16, 56);

    [-20, -6, 8, 22].forEach(fy => {
        targetCtx.fillStyle = boosting ? '#ef4444' : '#f59e0b';
        targetCtx.fillRect(-4, fy, 8, 8);
        targetCtx.fillStyle = '#020617';
        targetCtx.fillRect(-2, fy + 2, 4, 4);
    });

    targetCtx.restore();
}

function drawPixelIceberg(x, y) {
    ctx.save();
    ctx.translate(Math.round(x), Math.round(y));
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(-26, -6, 52, 22);
    ctx.fillStyle = '#bae6fd';
    ctx.fillRect(-22, -18, 44, 18);
    ctx.fillStyle = '#f0f9ff';
    ctx.fillRect(-14, -28, 28, 14);
    ctx.fillRect(-6, -34, 12, 6);
    ctx.restore();
}

function drawPixelMegaWall(y) {
    const wy = Math.round(y);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(0, wy - 40, canvas.width, 65);
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(0, wy - 65, canvas.width, 35);
    ctx.fillStyle = '#f0f9ff';
    for (let ix = 0; ix < canvas.width; ix += 42) {
        ctx.fillRect(ix + 6, wy - 85, 30, 25);
        ctx.fillRect(ix + 14, wy - 98, 14, 15);
    }
}

function drawPixelIcon(targetCtx, id, x, y, scale = 1) {
    targetCtx.save();
    targetCtx.translate(Math.round(x), Math.round(y));
    targetCtx.scale(scale, scale);

    if (id === 'WATCH' || id === 'watch') {
        targetCtx.fillStyle = '#f59e0b';
        targetCtx.fillRect(-12, -12, 24, 24);
        targetCtx.fillStyle = '#fef3c7';
        targetCtx.fillRect(-8, -8, 16, 16);
        targetCtx.fillStyle = '#0f172a';
        targetCtx.fillRect(-1, -6, 2, 7);
        targetCtx.fillRect(-1, -1, 6, 2);
    } else if (id === 'FIRE') {
        targetCtx.fillStyle = '#ea580c';
        targetCtx.fillRect(-10, -8, 20, 20);
        targetCtx.fillRect(-6, -16, 12, 8);
        targetCtx.fillStyle = '#fde047';
        targetCtx.fillRect(-6, -4, 12, 12);
    } else if (id === 'diamond') {
        targetCtx.fillStyle = '#2563eb';
        targetCtx.fillRect(-12, -4, 24, 10);
        targetCtx.fillRect(-8, -10, 16, 6);
        targetCtx.fillRect(-8, 6, 16, 6);
        targetCtx.fillRect(-4, 12, 8, 4);
        targetCtx.fillStyle = '#93c5fd';
        targetCtx.fillRect(-6, -6, 8, 6);
    } else if (id === 'violin') {
        targetCtx.fillStyle = '#92400e';
        targetCtx.fillRect(-8, -2, 16, 14);
        targetCtx.fillRect(-6, -10, 12, 8);
        targetCtx.fillStyle = '#451a03';
        targetCtx.fillRect(-2, -20, 4, 12);
        targetCtx.fillStyle = '#fbbf24';
        targetCtx.fillRect(-1, -18, 2, 26);
    } else if (id === 'door') {
        targetCtx.fillStyle = '#78350f';
        targetCtx.fillRect(-12, -16, 24, 32);
        targetCtx.strokeStyle = '#fbbf24';
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(-10, -14, 20, 28);
        targetCtx.strokeRect(-6, -10, 12, 8);
        targetCtx.strokeRect(-6, 2, 12, 8);
    } else if (id === 'telegraph') {
        targetCtx.fillStyle = '#d97706';
        targetCtx.fillRect(-10, -14, 20, 20);
        targetCtx.fillStyle = '#fef3c7';
        targetCtx.fillRect(-7, -11, 14, 14);
        targetCtx.fillStyle = '#92400e';
        targetCtx.fillRect(-4, 6, 8, 10);
    } else if (id === 'champagne') {
        targetCtx.fillStyle = '#15803d';
        targetCtx.fillRect(-6, -4, 12, 20);
        targetCtx.fillRect(-3, -14, 6, 10);
        targetCtx.fillStyle = '#fbbf24';
        targetCtx.fillRect(-3, -16, 6, 4);
        targetCtx.fillRect(-5, 2, 10, 5);
    } else if (id === 'plate') {
        targetCtx.fillStyle = '#f8fafc';
        targetCtx.fillRect(-13, -13, 26, 26);
        targetCtx.strokeStyle = '#f59e0b';
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(-10, -10, 20, 20);
        targetCtx.fillStyle = '#ef4444';
        targetCtx.fillRect(-3, -3, 6, 6);
    } else if (id === 'compass') {
        targetCtx.fillStyle = '#b45309';
        targetCtx.fillRect(-13, -13, 26, 26);
        targetCtx.fillStyle = '#0f172a';
        targetCtx.fillRect(-9, -9, 18, 18);
        targetCtx.fillStyle = '#ef4444';
        targetCtx.fillRect(-2, -8, 4, 8);
        targetCtx.fillStyle = '#f8fafc';
        targetCtx.fillRect(-2, 0, 4, 8);
    } else if (id === 'shoes') {
        targetCtx.fillStyle = '#78350f';
        targetCtx.fillRect(-14, -10, 10, 20);
        targetCtx.fillRect(4, -8, 10, 20);
        targetCtx.fillStyle = '#d97706';
        targetCtx.fillRect(-12, -4, 6, 2);
        targetCtx.fillRect(6, -2, 6, 2);
    } else if (id === 'rusticle') {
        targetCtx.fillStyle = '#9a3412';
        targetCtx.fillRect(-12, -16, 24, 8);
        targetCtx.fillRect(-10, -8, 6, 22);
        targetCtx.fillRect(-2, -8, 5, 26);
        targetCtx.fillRect(5, -8, 6, 18);
    } else if (id === 'wetwood') {
        targetCtx.fillStyle = '#451a03';
        targetCtx.fillRect(-14, -10, 28, 20);
        targetCtx.fillStyle = '#78350f';
        targetCtx.fillRect(-10, -6, 20, 4);
        targetCtx.fillRect(-10, 2, 16, 4);
        targetCtx.fillStyle = '#15803d';
        targetCtx.fillRect(6, -8, 6, 6);
    } else if (id === 'skeleton') {
        targetCtx.fillStyle = '#e2e8f0';
        targetCtx.fillRect(-8, -14, 16, 12);
        targetCtx.fillRect(-5, -2, 10, 4);
        targetCtx.fillStyle = '#0f172a';
        targetCtx.fillRect(-5, -10, 3, 4);
        targetCtx.fillRect(2, -10, 3, 4);
        targetCtx.fillStyle = '#cbd5e1';
        targetCtx.fillRect(-10, 5, 20, 3);
        targetCtx.fillRect(-8, 10, 16, 3);
    } else if (id === 'subdebris') {
        targetCtx.fillStyle = '#334155';
        targetCtx.fillRect(-14, -8, 28, 16);
        targetCtx.fillStyle = '#f8fafc';
        targetCtx.fillRect(-10, -5, 14, 10);
        targetCtx.fillStyle = '#ef4444';
        targetCtx.fillRect(6, -4, 5, 8);
    } else if (id === 'livefish') {
        targetCtx.fillStyle = '#f97316';
        targetCtx.fillRect(-10, -7, 18, 14);
        targetCtx.fillRect(-16, -10, 6, 20);
        targetCtx.fillStyle = '#fde047';
        targetCtx.fillRect(8, -11, 5, 3);
        targetCtx.fillStyle = '#fff';
        targetCtx.fillRect(3, -4, 4, 4);
        targetCtx.fillStyle = '#000';
        targetCtx.fillRect(5, -3, 2, 2);
    }

    targetCtx.restore();
}

function drawTierEmblem(cx, x, y, tierId) {
    cx.save();
    cx.translate(x, y);

    if (tierId === 'FIRST') {
        cx.fillStyle = '#fbbf24';
        cx.fillRect(-28, 6, 56, 12);
        cx.fillRect(-28, -12, 10, 18);
        cx.fillRect(-5, -18, 10, 24);
        cx.fillRect(18, -12, 10, 18);
        cx.fillStyle = '#ef4444';
        cx.fillRect(-25, -16, 4, 4);
        cx.fillRect(-2, -22, 4, 4);
        cx.fillRect(21, -16, 4, 4);
    } else if (tierId === 'SECOND') {
        cx.fillStyle = '#38bdf8';
        cx.fillRect(-4, -20, 8, 36);
        cx.fillRect(-18, -8, 36, 6);
        cx.fillRect(-20, 10, 40, 6);
        cx.fillStyle = '#fbbf24';
        cx.fillRect(-24, -18, 6, 6);
        cx.fillRect(18, -18, 6, 6);
    } else if (tierId === 'THIRD') {
        cx.strokeStyle = '#d97706';
        cx.lineWidth = 4;
        cx.strokeRect(-16, -16, 32, 32);
        cx.fillStyle = '#9a3412';
        cx.fillRect(-4, -22, 8, 44);
        cx.fillRect(-22, -4, 44, 8);
    } else {
        cx.fillStyle = '#d97706';
        cx.fillRect(-20, -20, 40, 40);
        cx.fillStyle = '#0f172a';
        cx.fillRect(-14, -14, 28, 28);
        cx.fillStyle = '#ef4444';
        cx.fillRect(-3, -12, 6, 12);
        cx.fillStyle = '#f8fafc';
        cx.fillRect(-3, 0, 6, 12);
        cx.fillStyle = '#fbbf24';
        cx.fillRect(-12, -3, 24, 6);
    }

    cx.restore();
}

function generateTitanicBoardingTicket(dRank, sRank, tier = getTicketTier(0, false)) {
    const c = document.getElementById('certCanvas');
    const cx = c.getContext('2d');
    const stubX = 810;

    cx.fillStyle = tier.bgOuter;
    cx.fillRect(0, 0, c.width, c.height);

    cx.fillStyle = tier.bgCard;
    cx.fillRect(24, 24, c.width - 48, c.height - 48);

    cx.strokeStyle = tier.borderMain;
    cx.lineWidth = 5;
    cx.strokeRect(36, 36, c.width - 72, c.height - 72);
    cx.strokeStyle = tier.borderSub;
    cx.lineWidth = 2;
    cx.strokeRect(46, 46, c.width - 92, c.height - 92);

    cx.fillStyle = tier.bgOuter;
    for (let py = 24; py <= c.height - 24; py += 26) {
        cx.beginPath();
        cx.arc(stubX, py, 8, 0, Math.PI * 2);
        cx.fill();
    }
    cx.strokeStyle = tier.borderMain;
    cx.setLineDash([8, 8]);
    cx.lineWidth = 2;
    cx.beginPath();
    cx.moveTo(stubX, 46);
    cx.lineTo(stubX, c.height - 46);
    cx.stroke();
    cx.setLineDash([]);

    cx.fillStyle = tier.headerBg;
    cx.fillRect(58, 58, stubX - 72, 64);

    cx.fillStyle = '#ffffff';
    cx.font = 'bold 24px DotGothic16, monospace';
    cx.textAlign = 'left';
    cx.fillText(tier.bannerTitle, 76, 98);

    cx.textAlign = 'right';
    cx.fillStyle = tier.headerText;
    cx.font = 'bold 19px DotGothic16, monospace';
    cx.fillText(tier.serialNo, stubX - 24, 98);

    cx.textAlign = 'left';
    cx.fillStyle = '#1c1917';
    cx.font = 'bold 48px DotGothic16, monospace';
    cx.fillText(tier.id === 'ADVENTURER' ? 'WHITE STAR GUILD' : 'R.M.S. TITANIC', 76, 180);

    cx.fillStyle = '#57534e';
    cx.font = 'bold 20px DotGothic16, monospace';
    cx.fillText(
        tier.id === 'ADVENTURER'
            ? 'ADVENTURER EXPLORATION & DEEP-SEA SALVAGE PERMIT'
            : 'SOUTHAMPTON ➔ CHERBOURG ➔ QUEENSTOWN ➔ NEW YORK',
        78,
        216
    );

    cx.fillStyle = tier.fieldBg;
    cx.strokeStyle = tier.borderSub;
    cx.lineWidth = 2;
    cx.fillRect(76, 240, 480, 96);
    cx.strokeRect(76, 240, 480, 96);

    cx.fillStyle = '#57534e';
    cx.font = '16px DotGothic16, monospace';
    cx.fillText(
        tier.id === 'ADVENTURER' ? 'EXPLORER NAME / 冒險者署名' : 'PASSENGER NAME / 登船乘客署名',
        92,
        266
    );

    cx.fillStyle = tier.accentText;
    cx.font = 'bold 38px DotGothic16, monospace';
    cx.fillText(state.playerName, 92, 316);

    cx.fillStyle = '#0b192c';
    cx.fillRect(574, 240, 214, 152);
    cx.strokeStyle = tier.borderMain;
    cx.lineWidth = 3;
    cx.strokeRect(574, 240, 214, 152);

    drawPixelTitanic(cx, 628, 318, -0.14, tier.id === 'FIRST', 0.78);
    drawTierEmblem(cx, 738, 315, tier.id);

    const drawTicketField = (fx, fy, fw, lbl, val) => {
        cx.fillStyle = tier.fieldBg;
        cx.strokeStyle = tier.borderSub;
        cx.lineWidth = 2;
        cx.fillRect(fx, fy, fw, 64);
        cx.strokeRect(fx, fy, fw, 64);

        cx.fillStyle = '#57534e';
        cx.font = '14px DotGothic16, monospace';
        cx.fillText(lbl, fx + 10, fy + 22);

        cx.fillStyle = '#1c1917';
        cx.font = 'bold 20px DotGothic16, monospace';
        cx.fillText(val, fx + 10, fy + 50);
    };

    drawTicketField(76, 348, 150, 'DATE / 簽發日', '10 APR 1912');
    drawTicketField(236, 348, 155, 'CLASS / 票級', tier.deckCode);
    drawTicketField(401, 348, 155, 'MAX KNOTS', `${state.maxKnots.toFixed(1)} KTS`);

    drawTicketField(76, 426, 345, `第一幕駕駛評分 · ${dRank}`, `${state.driverScore} PTS`);
    drawTicketField(433, 426, 355, `第二幕打撈評分 · ${sRank}`, `${state.salvageScore} PTS`);

    const stubCenter = 950;
    cx.textAlign = 'center';
    cx.fillStyle = tier.accentText;
    cx.font = 'bold 21px DotGothic16, monospace';
    cx.fillText(tier.stubClass, stubCenter, 96);

    cx.fillStyle = '#1c1917';
    cx.font = 'bold 22px DotGothic16, monospace';
    cx.fillText(tier.id === 'ADVENTURER' ? 'GUILD PERMIT' : 'R.M.S. TITANIC', stubCenter, 178);

    cx.fillStyle = tier.accentText;
    cx.font = 'bold 24px DotGothic16, monospace';
    cx.fillText(state.playerName, stubCenter, 248);

    cx.fillStyle = '#57534e';
    cx.font = '14px DotGothic16, monospace';
    cx.fillText('TOTAL SCORE', stubCenter, 304);

    cx.fillStyle = '#1c1917';
    cx.font = 'bold 42px DotGothic16, monospace';
    cx.fillText(`${state.driverScore + state.salvageScore}`, stubCenter, 354);

    cx.fillStyle = '#57534e';
    cx.font = '14px DotGothic16, monospace';
    cx.fillText('41°43′N 49°56′W', stubCenter, 474);
    cx.fillText(tier.isBoardingEligible ? '"BOARDING APPROVED"' : '"QUEST IN PROGRESS"', stubCenter, 502);

    return c.toDataURL('image/png');
}

// ==========================================
// 10. 畫面渲染引擎（第一幕 & 第二幕）
// ==========================================
function drawSeaAndShip() {
    ctx.fillStyle = '#040b16';
    ctx.fillRect(0, 0, canvas.width, 165);

    ctx.fillStyle = '#f8fafc';
    state.stars.forEach(s => {
        ctx.fillRect(s.x, s.y, s.size, s.size);
    });

    ctx.fillStyle = '#082036';
    ctx.fillRect(0, 165, canvas.width, canvas.height - 165);

    ctx.fillStyle = 'rgba(186, 230, 253, 0.14)';
    for (let wy = 190; wy < canvas.height; wy += 65) {
        const wx = ((Date.now() * 0.18 + wy * 3) % (canvas.width + 60)) - 30;
        ctx.fillRect(wx, wy, 28, 2);
    }

    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    [152, 268].forEach(lx => {
        for (let y = 175; y < canvas.height; y += 36) {
            ctx.fillRect(lx, y, 3, 18);
        }
    });

    state.obstacles.forEach(o => {
        if (o.kind === 'ICE') drawPixelIceberg(o.x, o.y);
        else drawPixelIcon(ctx, o.kind, o.x, o.y, 1.1);
    });

    if (state.megaWall) {
        drawPixelMegaWall(state.megaWall.y);
    }

    drawPixelTitanic(ctx, state.shipX, state.shipY, state.shipTilt, state.boostTimer > 0, 1);

    if (state.phase === 'SINKING') {
        if (state.sinkTimer < 4.6) {
            ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 3;
            ctx.fillRect(26, 210, 368, 122);
            ctx.strokeRect(26, 210, 368, 122);

            drawPixelJackAndRose(74, 271);

            ctx.textAlign = 'left';
            ctx.fillStyle = '#38bdf8';
            ctx.font = '11.5px DotGothic16, monospace';
            ctx.fillText('⚠️ 撞擊巨型冰山 · 船身下沉中', 120, 242);

            ctx.fillStyle = '#fde047';
            ctx.font = 'bold 17px DotGothic16, monospace';
            ctx.fillText('"You jump, I jump,', 120, 272);
            ctx.fillText(' remember?"', 120, 294);

            ctx.fillStyle = '#cbd5e1';
            ctx.font = '11.5px DotGothic16, monospace';
            ctx.fillText('即將隨船下潛至 3,800m 海床...', 120, 318);
        } else {
            ctx.fillStyle = 'rgba(2, 6, 23, 0.78)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            ctx.textAlign = 'center';
            ctx.fillStyle = '#38bdf8';
            ctx.font = '15px DotGothic16, monospace';
            ctx.fillText('潛水器下潛中...', 210, 250);

            ctx.fillStyle = '#fbbf24';
            ctx.font = 'bold 38px DotGothic16, monospace';
            ctx.fillText(`${state.depthMeters} m`, 210, 300);

            ctx.fillStyle = '#94a3b8';
            ctx.font = '13px DotGothic16, monospace';
            ctx.fillText('目標深度：3,800m 鐵達尼號海床殘骸區', 210, 340);
        }
    }
}

function drawAct2() {
    ctx.fillStyle = '#030b14';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#0c1e33';
    ctx.fillRect(35, 340, 345, 95);
    ctx.fillRect(75, 305, 220, 35);

    state.seaItems.forEach(item => {
        if (item.gone || item.spawnDelay > 0) return;
        const dist = Math.hypot(state.spotX - item.x, state.spotY - item.y);
        const lit = dist < 125;
        const lifeRatio = Math.max(0, item.lifeLeft / item.maxLife);

        if (lit) {
            ctx.save();
            ctx.globalAlpha = Math.max(0.35, lifeRatio);
            ctx.strokeStyle = lifeRatio < 0.35 ? '#ef4444' : '#fbbf24';
            ctx.lineWidth = 2;
            ctx.strokeRect(Math.round(item.x - 22), Math.round(item.y - 22), 44, 44);
            drawPixelIcon(ctx, item.id, item.x, item.y, 1.15);

            ctx.fillStyle = '#0f172a';
            ctx.fillRect(Math.round(item.x - 20), Math.round(item.y + 25), 40, 4);
            ctx.fillStyle = lifeRatio < 0.35 ? '#ef4444' : '#38bdf8';
            ctx.fillRect(Math.round(item.x - 20), Math.round(item.y + 25), Math.round(40 * lifeRatio), 4);
            ctx.restore();
        } else {
            if (lifeRatio < 0.35 && Math.floor(Date.now() / 100) % 2 === 0) return;
            ctx.fillStyle = `rgba(56, 189, 248, ${0.18 + lifeRatio * 0.28})`;
            ctx.fillRect(Math.round(item.x - 3), Math.round(item.y - 3), 6, 6);
        }
    });

    const grad = ctx.createRadialGradient(state.spotX, state.spotY, 20, state.spotX, state.spotY, 130);
    grad.addColorStop(0, 'rgba(253, 224, 71, 0.14)');
    grad.addColorStop(0.75, 'rgba(8, 25, 45, 0.35)');
    grad.addColorStop(1, 'rgba(2, 6, 14, 0.88)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(state.spotX, state.spotY, 105, 0, Math.PI * 2);
    ctx.stroke();

    if (state.grapple) {
        const p = Math.sin(state.grapple.progress * Math.PI);
        const gx = 210 + (state.grapple.item.x - 210) * p;
        const gy = 10 + (state.grapple.item.y - 10) * p;

        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(210, 0);
        ctx.lineTo(gx, gy);
        ctx.stroke();

        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(gx - 8, gy - 4, 16, 10);
    }
}

function drawParticles() {
    for (let i = state.particles.length - 1; i >= 0; i--) {
        const p = state.particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 0.035;
        if (p.life <= 0) {
            state.particles.splice(i, 1);
            continue;
        }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x), Math.round(p.y), 4, 4);
        ctx.globalAlpha = 1;
    }
}

// ==========================================
// 11. 主迴圈與事件綁定（完整支援電腦滑鼠與手機觸控滑動）
// ==========================================
let lastTime = performance.now();

function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    ctx.save();
    if (state.shake > 0) {
        state.shake--;
        ctx.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    }

    if (state.phase === 'TUT_LOBBY' || state.phase === 'LOBBY_GUILD') {
        if (state.phase === 'LOBBY_GUILD') updateLobby(dt);
        drawGuildLobby();
    } else if (state.phase === 'LOBBY_DOCK') {
        updateLobby(dt);
        drawDockLobby();
    } else if (state.phase === 'ACT1') {
        updateAct1(dt);
        drawSeaAndShip();
    } else if (state.phase === 'SINKING') {
        updateSinking(dt);
        drawSeaAndShip();
    } else if (state.phase === 'ACT2' || state.phase === 'TUT2') {
        if (state.phase === 'ACT2') updateAct2(dt);
        drawAct2();
    } else {
        drawSeaAndShip();
    }

    drawParticles();
    ctx.restore();
    requestAnimationFrame(loop);
}

// 按鈕事件
document.getElementById('btn-go-dock').addEventListener('click', enterDockLobby);
document.getElementById('btn-replay').addEventListener('click', () => {
    ui.overlayResult.classList.add('hidden');
    enterGuildLobby();
});
document.getElementById('btn-view-ticket').addEventListener('click', () => {
    if (state.hasTicket) ui.overlayResult.classList.remove('hidden');
});

document.getElementById('btn-left').addEventListener('click', () => shiftLane(-1));
document.getElementById('btn-right').addEventListener('click', () => shiftLane(1));
document.getElementById('btn-confirm-curation').addEventListener('click', confirmCurationAndFinish);

document.getElementById('btn-mute').addEventListener('click', e => {
    isMuted = !isMuted;
    e.target.textContent = isMuted ? '🔇' : '🔊';
});

document.getElementById('btn-toggle-lb').addEventListener('click', () => {
    loadLeaderboard();
    ui.overlayLb.classList.remove('hidden');
});
document.getElementById('btn-close-lb').addEventListener('click', () => {
    ui.overlayLb.classList.add('hidden');
});

document.getElementById('btn-download').addEventListener('click', () => {
    const url = document.getElementById('cert-img').src;
    const tierId = state.ticketTier ? state.ticketTier.id : 'ADVENTURER';
    const a = document.createElement('a');
    a.download = `RMS_Titanic_${tierId}_Ticket_${state.playerName}.png`;
    a.href = url;
    a.click();
});

canvas.style.touchAction = 'none';
canvas.style.webkitUserSelect = 'none';
canvas.style.userSelect = 'none';

function getCanvasPos(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: Math.max(0, Math.min(canvas.width, ((clientX - rect.left) / rect.width) * canvas.width)),
        y: Math.max(0, Math.min(canvas.height, ((clientY - rect.top) / rect.height) * canvas.height))
    };
}

function handleCanvasTapOrPress(p) {
    if (state.phase === 'LOBBY_GUILD' || state.phase === 'LOBBY_DOCK') {
        if (state.phase === 'LOBBY_DOCK' && state.boardedShip) return;

        const stations = state.phase === 'LOBBY_GUILD' ? GUILD_STATIONS : DOCK_STATIONS;
        let clickedStation = null;
        for (const st of stations) {
            if (Math.hypot(p.x - st.x, p.y - st.y) <= st.radius) {
                clickedStation = st;
                break;
            }
        }

        if (state.phase === 'LOBBY_GUILD' && !clickedStation) {
            for (const npc of state.lobbyNpcs) {
                if (Math.hypot(p.x - npc.x, p.y - npc.y) <= 28) {
                    showFeedback(`💬 ${npc.name}：「${npc.chat}」`, '#38bdf8');
                    playTone(460, 'sine', 0.06, 0.05);
                    break;
                }
            }
        }

        state.avatar.targetX = clickedStation ? clickedStation.x : p.x;
        state.avatar.targetY = clickedStation ? clickedStation.y + 18 : p.y;
        state.avatar.pendingAction = clickedStation ? clickedStation.id : null;
    } else if (state.phase === 'ACT1') {
        if (p.x < canvas.width / 2) shiftLane(-1);
        else shiftLane(1);
    } else if (state.phase === 'ACT2') {
        state.spotX = p.x;
        state.spotY = p.y;
        tryGrabAt(p.x, p.y);
    }
}

canvas.addEventListener('mousemove', e => {
    if (state.phase === 'ACT2') {
        const p = getCanvasPos(e.clientX, e.clientY);
        state.spotX = p.x;
        state.spotY = p.y;
    }
});

canvas.addEventListener('mousedown', e => {
    const p = getCanvasPos(e.clientX, e.clientY);
    handleCanvasTapOrPress(p);
});

canvas.addEventListener('touchstart', e => {
    if (e.cancelable) e.preventDefault();
    if (!e.touches || e.touches.length === 0) return;
    const t = e.touches[0];
    const p = getCanvasPos(t.clientX, t.clientY);
    handleCanvasTapOrPress(p);
}, { passive: false });

canvas.addEventListener('touchmove', e => {
    if (e.cancelable) e.preventDefault();
    if (!e.touches || e.touches.length === 0) return;
    const t = e.touches[0];
    const p = getCanvasPos(t.clientX, t.clientY);

    if (state.phase === 'ACT2') {
        state.spotX = p.x;
        state.spotY = p.y;
    } else if (state.phase === 'LOBBY_GUILD' || state.phase === 'LOBBY_DOCK') {
        if (!(state.phase === 'LOBBY_DOCK' && state.boardedShip)) {
            state.avatar.targetX = p.x;
            state.avatar.targetY = p.y;
            state.avatar.pendingAction = null;
        }
    }
}, { passive: false });

window.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    state.keysPressed[k] = true;

    if (!ui.overlayNameModal.classList.contains('hidden')) {
        if (e.key === 'Enter') document.getElementById('btn-save-lobby-name').click();
        return;
    }

    if (e.key === 'Enter') {
        if (state.phase === 'TUT_LOBBY' || state.phase === 'TUT1' || state.phase === 'TUT2') {
            document.getElementById('btn-tut-go').click();
        }
    } else if ((k === 'e' || e.key === ' ') && (state.phase === 'LOBBY_GUILD' || state.phase === 'LOBBY_DOCK')) {
        if (state.nearbyStation) {
            e.preventDefault();
            triggerStationAction(state.nearbyStation.id);
        }
    } else if (state.phase === 'ACT1') {
        if (k === 'a' || e.key === 'ArrowLeft') shiftLane(-1);
        if (k === 'd' || e.key === 'ArrowRight') shiftLane(1);
    }
});

window.addEventListener('keyup', e => {
    state.keysPressed[e.key.toLowerCase()] = false;
});

// 初始化啟動：先簽發見習冒險者通行證，再進入大廳操作教學導覽
initStars();
initLobbyNpcs();
issueStarterAdventurerTicket();
initFirebase();
updateLobbyHUD();
openTutorial('LOBBY');
requestAnimationFrame(loop);