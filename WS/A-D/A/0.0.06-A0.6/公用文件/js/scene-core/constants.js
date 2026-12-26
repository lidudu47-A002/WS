// ---------- 监狱/黑屋 共享常量定义 ----------
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// UI元素
const victoryMsgDiv = document.getElementById('victoryMessage');
const nextMapBtn = document.getElementById('nextMapBtn');
const saveMsgDiv = document.getElementById('saveMessage');
const respawnMsgDiv = document.getElementById('respawnMessage');
const loadMsgDiv = document.getElementById('loadMessage');
const statusPanel = document.getElementById('statusPanel');
const shopPanel = document.getElementById('shopPanel');
const confirmModal = document.getElementById('confirmModal');
const panelLevel = document.getElementById('panelLevel');
const panelExp = document.getElementById('panelExp');
const panelGold = document.getElementById('panelGold');
const panelKills = document.getElementById('panelKills');
const panelChunk = document.getElementById('panelChunk');
const panelAtk = document.getElementById('panelAtk');
const panelMult = document.getElementById('panelMult');

// 世界参数
const CHUNK_SIZE = 400;
const VIEW_W = 800, VIEW_H = 400;
const WORLD_H = 400;

// =====================================================================
// 高分屏适配（优化报告 4.1）
// ---------------------------------------------------------------------
// 问题：画布位图原先固定 800×400，而 CSS 把显示尺寸限制为 min(95vw,800px)
//       （见 公用文件/css/style.css 的 canvas 规则），在 2x/3x 屏与手机上
//       位图被拉伸显示，整体发虚，且没有任何 resize 响应（game-loop.js 中
//       innerWidth 仅出现 1 次，主循环从不监听窗口尺寸）。
// 做法：把「位图尺寸」与「显示尺寸」彻底分离——
//       位图尺寸 = 逻辑尺寸 × dpr，再用 ctx.scale(dpr, dpr) 归一，
//       于是全部业务代码（渲染、碰撞、UI 布局）仍按 800×400 书写，一处不改；
//       显示尺寸继续由 CSS 决定，位图密度只影响清晰度。
// dpr 上限取 2：全工程素材最大仅 128×128、主流为 48×48（见报告 4.2），
//       超过 2x 再提高位图密度收益极低，却会让显存与填充开销翻倍。
// =====================================================================
const WS_DPR_MAX = 2;

function wsGetDpr() {
    const raw = window.devicePixelRatio || 1;
    const d = Math.min(Math.max(raw, 1), WS_DPR_MAX);
    return d > 0 ? d : 1;
}

// 重算位图尺寸并重置上下文变换；窗口 resize、跨屏移动、浏览器缩放都会走到这里
function wsApplyCanvasDPR() {
    const dpr = wsGetDpr();
    const nextW = Math.round(VIEW_W * dpr);
    const nextH = Math.round(VIEW_H * dpr);
    if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
    }
    // ⚠️ 给 canvas.width/height 赋值会重置整个 2D 上下文状态，
    //    变换矩阵与插值开关必须在赋值之后重新设置，否则会回到恒等变换 + 平滑采样。
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;   // 像素风：放大走最近邻，避免模糊插值
}

wsApplyCanvasDPR();

window.addEventListener('resize', wsApplyCanvasDPR);
window.addEventListener('orientationchange', wsApplyCanvasDPR);

// 把窗口拖到不同缩放比例的显示器时，部分浏览器只改 devicePixelRatio 而不触发 resize，
// 这里用 matchMedia 监听当前 dpr 档位变化，兜住这种情况（无 matchMedia 时跳过）。
(function wsWatchDprChange() {
    if (!window.matchMedia) return;
    function bind() {
        let mq = null;
        try {
            mq = window.matchMedia('(resolution: ' + wsGetDpr() + 'dppx)');
        } catch (e) {
            return;
        }
        if (!mq || typeof mq.addEventListener !== 'function') return;
        mq.addEventListener('change', function () {
            wsApplyCanvasDPR();
            bind();
        });
    }
    bind();
})();


// ---------- 地图差异：黑屋20，监狱15 ----------
// 由各地图的 HTML 中重新定义 MAP_CHUNKS 和 WORLD_W
let MAP_CHUNKS = 20;
let WORLD_W = MAP_CHUNKS * CHUNK_SIZE;

// 物理
const GRAVITY = 0.4;
const JUMP_POWER = -8;
const GROUND_Y_OFFSET = 10;
const STAND_H = 30, DUCK_H = 15;

// 攻击与战斗
const ATK_DUR = 200;
const ATK_RANGE = 20;
const STUN_DUR = 12;

// 敌人
const RED_ENEMY_MAX = 3;
const BLACK_ENEMY_MAX = 2;
const ENEMY_W = 30, ENEMY_H = 30;
const ENEMY_SPD = 1.2;
const ENEMY_HP = 300;
const SMALL_BLOCK_HP = 100;
const SMALL_BLOCK_W = 15, SMALL_BLOCK_H = 15;
const SMALL_BLOCK_SPD = 0.6;
const SMALL_MERGE_TEAM = 3;
const SMALL_MERGE_WINDUP_MS = 1500;
const SMALL_MERGE_APPROACH_SPEED = 2.2;
const BLACK_ENEMY_COLOR = '#000000';
const BLACK_ENEMY_BULLET_DAMAGE = 5;
const BLACK_ENEMY_BULLET_SPEED = 3;
const BLACK_ENEMY_ATTACK_COOLDOWN = 5000;
const ENEMY_RANGED_ATTACK_COOLDOWN = 4000;
const BLACK_ENEMY_BULLET_MAX_DISTANCE = 2000;

// 基础伤害
const BASE_ATTACK_DAMAGE = 10;

// 箭矢飞行重力
const ARROW_FLY_GRAV = 0.05;

// 弓箭重力
const ARROW_GRAV = 0.025;

// BOSS
const BOSS_SIZE = 200;
// BOSS 血量：与 公用文件/boss-battle/js/config.js 的 bossHp 口径一致（黑屋 750 / 监狱 500）
const BOSS_HP = (window.WS_SCENE_CONFIG && window.WS_SCENE_CONFIG.id === 'prison') ? 500 : 750;
const BOSS_SPEED = 1.5;
let BOSS_X = WORLD_W - BOSS_SIZE;
let BOSS_Y = WORLD_H - BOSS_SIZE - GROUND_Y_OFFSET;

// 玩家属性
const PLAYER_MAX_HP_BASE = 100;
let playerHP = PLAYER_MAX_HP_BASE;
let currentMaxHp = PLAYER_MAX_HP_BASE;
let gold = 0, exp = 0, level = 1, killCount = 0;
const EXP_PER_LV = 100;
let normalAttackMult = 1.0;
let skillDamageMult = 1.0;

// 状态标志
let gameOver = false, panelVisible = false;   // X2#4：原 victory 变量从不置真，已删除（BOSS 击败提示改走 #victoryMessage）
let cameraX = 0;

// 动态对象
let enemies = [];
let projectiles = [];
let boss = null;
let damageNumbers = [];

// 鼠标/键盘状态
let mouseScreenX = 0, mouseScreenY = 0;
let left = false, right = false, jumpUsed = false, shiftDown = false, arrowDown = false;

// 激光
let lasers = [];
let lastLaser = 0;
const LASER_DMG = 10, LASER_WARN = 1000, LASER_ACT = 500, LASER_CD = 5000, LASER_INTERVAL = 100;

// 装饰：由场景 scene-config.js 的 deco 配置统一生成（第 10 条合流，本文件不再硬编码场景装饰）

// 存档点
const SAVE_ZONE_W = 200;
const SAVE_OFFSET = 100;
let savePoints = [];
let lastSaveTime = 0;
const SAVE_COOLDOWN = 5000;
let savedData = { hp: PLAYER_MAX_HP_BASE, worldX: 0, gold: 0, exp: 0, level: 1, kills: 0, normalAttackMult:1.0, skillDamageMult:1.0 };
let hasSave = false;
const SAVE_INTERVAL = 10 * CHUNK_SIZE;
for (let i = 1; i * SAVE_INTERVAL < WORLD_W; i++) {
    let zoneX = i * SAVE_INTERVAL + SAVE_OFFSET;
    savePoints.push({ x: zoneX, width: SAVE_ZONE_W, starX: zoneX + SAVE_ZONE_W/2 });
}

// 刷新点
let SPAWN_POINTS = [], chunkSpawnPoints = [];
let redChunkLastSpawn = Array(MAP_CHUNKS).fill(0);
let blackChunkLastSpawn = Array(MAP_CHUNKS).fill(0);
function genSpawnPoints() {
    SPAWN_POINTS = [];
    let pad = 100;
    for (let i = 0; i < MAP_CHUNKS; i++) {
        let x = pad + (i / (MAP_CHUNKS-1)) * (WORLD_W - 2*pad);
        SPAWN_POINTS.push(Math.floor(x));
    }
    chunkSpawnPoints = Array.from({ length: MAP_CHUNKS }, () => []);
    SPAWN_POINTS.forEach((x, idx) => {
        let c = Math.floor(x / CHUNK_SIZE);
        chunkSpawnPoints[c].push(x);
    });
}
genSpawnPoints();

// 玩家对象
let player = {
    x: 0, y: 0, w: 30, h: STAND_H,
    vx: 0, vy: 0, facing: 1,
    attacking: false, attackStart: 0,
    visualOffX: 0, jumpsLeft: 2,
    lockMovement: false
};
function getGroundY() { return WORLD_H - player.h - GROUND_Y_OFFSET; }
player.y = getGroundY();

// 存档图片
let saveStarImage = null;

// 辅助函数
function rectCollide(a, b) { return !(b.x >= a.x + a.w || b.x + b.w <= a.x || b.y >= a.y + a.h || b.y + b.h <= a.y); }

// 渲染与镜头辅助常量
const DEAD_ZONE_LEFT = VIEW_W / 3;
const DEAD_ZONE_RIGHT = VIEW_W * 2 / 3;
const ANIMATION_SIZE = 32 * 2;

// ========== 天赋 & 成就 ==========
let talentPoints = 0;
let learnedTalents = [];
let talentAttackMult = 1;
let talentSpeedMult = 1;
let talentMaxHpBonus = 0;
let talentTripleJump = false;

let achievementsUnlocked = [];
let totalGoldEarned = 0;
let bossDefeated = false;

// ---------- BOSS 击败记录（与 公用文件/boss-battle/js/config.js 的 ws_boss_cleared 共用） ----------
// 场景口径：主游戏用 WS_SCENE_ID（'black' / 'prison'），BOSS 战用 SCENE.key（'blackroom' / 'prison'）
// 两者必须在此统一映射，否则黑屋胜利会被记成监狱、或跳转 URL 带错场景。
function wsGetBossSceneKey() {
    var id = String(window.WS_SCENE_ID || window.__WS_SCENE__ || '').toLowerCase();
    if (id === 'prison') return 'prison';
    if (id === 'black' || id === 'blackroom') return 'blackroom';
    if (typeof window.WS_isPrison === 'function' && window.WS_isPrison()) return 'prison';
    return 'blackroom';
}

// 该场景的 BOSS 是否已在 BOSS 战中被击败（清档后自动重新出现）
function wsBossCleared(sceneKey) {
    try {
        const rec = JSON.parse(wsSafeGet('ws_boss_cleared') || '{}');
        if (!rec || typeof rec !== 'object') return false;
        return rec[sceneKey || wsGetBossSceneKey()] === true;
    } catch (e) {
        return false;
    }
}

// 当前场景是否应该完全不放 BOSS（BOSS 战已胜 或 主游戏内已判定击败）
// 链路保证：进入监狱必先清黑屋，因此 bossDefeated 为真时两个场景的 BOSS 都已清。
function wsBossShouldSkip() {
    if (typeof bossDefeated !== 'undefined' && bossDefeated === true) return true;
    return wsBossCleared();
}

// UI 开关
let talentOpen = false;
let achievementOpen = false;

// ========== 十字架 ==========
let hasCross = false;
let crossHealTimer = 0;
let crossCooldownTimer = 0;
const CROSS_HEAL_INTERVAL = 1000;
const CROSS_HEAL_AMOUNT = 2;
const CROSS_HP_BONUS_RATIO = 0.1;
const CROSS_SAVE_COOLDOWN = 10000;
let crossProtectionAvailable = true;

// ========== 小丑面具 ==========
let hasClownMask = false;
let clownMaskDamageTimer = 0;
const CLOWN_MASK_HP_DRAIN_INTERVAL = 1000;
const CLOWN_MASK_HP_DRAIN_AMOUNT = 1;
const CLOWN_MASK_MULTIPLIER = 4;

// ========== 神父服（苏褡） ==========
let hasPriestRobes = false;

// ========== 状态常量 ==========
// 火焰
const FIRE_DAMAGE_BASE = 4;
const FIRE_DAMAGE_PER_LEVEL = 2;
const FIRE_DECAY_INTERVAL = 3000;

// 减速/冰冻
const SLOW_DECAY_INTERVAL = 3000;
const FREEZE_DURATION = 2;
const SLOW_BASE = 0.15;
const SLOW_PER_LEVEL = 0.05;
const FREEZE_DAMAGE_BONUS = 0.2;

// 电离子
const LIGHTNING_DAMAGE_BASE = 5;
const LIGHTNING_DAMAGE_PER_LEVEL = 5;
const LIGHTNING_INTERVAL_BASE = 2000;
const LIGHTNING_INTERVAL_PER_LEVEL = 500;
const LIGHTNING_DECAY_INTERVAL = 8000;
const LIGHTNING_BONUS_MULTIPLIER = 2;

// 黑洞
const BLACKHOLE_DAMAGE_INTERVAL = 1000;
const BLACKHOLE_ATTRACT_STRENGTH = 0.4;

// 虚弱
const WEAK_DECAY_INTERVAL = 3000;
const WEAK_MAX_LEVEL = 3;
const WEAK_SPEED_REDUCTION_PER_LEVEL = 0.1;
const WEAK_DAMAGE_REDUCTION_PER_LEVEL = 0.2;

// ========== 神父服被动效果常量 ==========
const PRIEST_PRAY_CHANCE = 0.07;          // 祈祷免疫概率 7%
const PRIEST_PRAY_BOSS_BONUS = 0.05;     // Boss战额外 5%
const PRIEST_PREACH_CHANCE = 0.04;       // 说教概率 4%
const PRIEST_PREACH_MASKED = 0.02;       // 戴面具说教概率 2%
const PRIEST_MASS_CHANCE = 0.15;         // 弥撒概率 15%
const PRIEST_MASS_MASKED = 0.10;         // 戴面具弥撒概率 10%
const PRIEST_PREACH_DURATION = 4000;     // 僵直 4 秒
const PRIEST_MASS_DURATION = 10000;      // 魅惑 10 秒
const PRIEST_BOSS_SKIP_CHANCE = 0.02;    // Boss跳过回合概率 2%
const PRIEST_CHARM_SPEED_MIN = 0.7;      // 魅惑攻速下限 70%
const PRIEST_CHARM_SPEED_MAX = 0.9;      // 魅惑攻速上限 90%

// ========== 状态系统（GPU 计算用） ==========
// 状态标志位（使用位掩码）
const STATE_FLAGS = {
    NONE: 0,
    CHARMED: 1 << 0,      // 1
    BURNING: 1 << 1,      // 2
    FROZEN: 1 << 2,       // 4
    SLOWED: 1 << 3,       // 8
    LIGHTNING: 1 << 4,    // 16
    BLACKHOLE: 1 << 5,    // 32
    WEAKENED: 1 << 6,     // 64
    STUNNED: 1 << 7,      // 128 (僵直)
};

// 阵营枚举
const CAMP = {
    ENEMY: 0,
    ALLY: 1,
};

// 状态名称映射
const STATE_NAMES = {
    1: '魅惑',
    2: '火焰',
    4: '冰冻',
    8: '减速',
    16: '电离子',
    32: '黑洞',
    64: '虚弱',
    128: '僵直'
};

// ========== 角色系统（黑屋+监狱） ==========
let currentCharacter = 'ava';
let characterUnlocked = false;
const CHARACTERS = {
    ava: {
        name: 'Ava', color: '#ffffff', id: 'ava',
        level: 1, exp: 0,
        potionAtkMult: 1.0, potionSkillMult: 1.0,
        savedWeapon: null, savedEquipSlots: null
    },
    bl: {
        name: 'Bl', color: '#44aaff', id: 'bl',
        level: 1, exp: 0,
        potionAtkMult: 1.0, potionSkillMult: 1.0,
        savedWeapon: null, savedEquipSlots: null
    }
};
// 经验物品（独立资源，不占背包/快捷栏格子）
const BASIC_EXP_VALUE = 50;   // 基础经验 = 50 EXP
const MID_EXP_VALUE = 100;    // 中等经验 = 100 EXP
const EXP_CAP_LEVEL = 50;     // 等级上限 50
const HP_POTION_HEAL = 30;
let basicExp = 0, midExp = 0;
// 升级所需经验：数字公式（递增），50 级封顶
function expToNext(level) { return Math.floor(50 * Math.pow(Math.max(1, level), 1.5)); }
function getCurrentChar() { return CHARACTERS[currentCharacter] || CHARACTERS.ava; }
function addExpToChar(charId, amount) {
    const ch = CHARACTERS[charId] || CHARACTERS.ava;
    ch.exp += amount;
    while (ch.level < EXP_CAP_LEVEL && ch.exp >= expToNext(ch.level)) {
        ch.exp -= expToNext(ch.level);
        ch.level++;
        if (typeof checkAchievements === 'function') checkAchievements();
    }
    if (ch.level >= EXP_CAP_LEVEL) ch.exp = Math.min(ch.exp, expToNext(ch.level) - 1);
}
// 挂载到 window
window.hasCross = hasCross;
window.crossHealTimer = crossHealTimer;
window.crossCooldownTimer = crossCooldownTimer;
window.crossProtectionAvailable = crossProtectionAvailable;
window.hasClownMask = hasClownMask;
window.clownMaskDamageTimer = clownMaskDamageTimer;
window.damageNumbers = damageNumbers;
window.currentCharacter = currentCharacter;
window.characterUnlocked = characterUnlocked;
window.basicExp = basicExp;
window.midExp = midExp;
window.getCurrentChar = getCurrentChar;
window.expToNext = expToNext;
window.addExpToChar = addExpToChar;
window.BASIC_EXP_VALUE = BASIC_EXP_VALUE;
window.MID_EXP_VALUE = MID_EXP_VALUE;
window.hasPriestRobes = hasPriestRobes;
window.STATE_FLAGS = STATE_FLAGS;
window.CAMP = CAMP;

let _lastUpdateTime = 0;
window._lastUpdateTime = _lastUpdateTime;

// ---------- 更新玩家最大生命值 ----------
function updatePlayerMaxHp() {
    let bonus = (talentMaxHpBonus || 0);
    if (window.hasCross) {
        bonus += Math.floor(PLAYER_MAX_HP_BASE * CROSS_HP_BONUS_RATIO);
    }
    let baseMax = PLAYER_MAX_HP_BASE + bonus;
    if (window.hasClownMask) {
        baseMax *= CLOWN_MASK_MULTIPLIER;
    }
    currentMaxHp = baseMax;
    if (playerHP > currentMaxHp) playerHP = currentMaxHp;
}

window.updatePlayerMaxHp = updatePlayerMaxHp;

/* 控制台改血量专用：playerHP 是顶层 let，new Function 内只能拿到按值拷贝的形参，
   直接写 window.playerHP 不会影响真实变量。这里提供受控写入（截断到 [0, currentMaxHp]）。 */
window.setPlayerHP = function (v) {
    const n = Number(v);
    if (!isFinite(n)) return playerHP;
    playerHP = Math.min(currentMaxHp, Math.max(0, n));
    return playerHP;
};
window.getPlayerHP = function () { return playerHP; };
window.getCurrentMaxHp = function () { return currentMaxHp; };

/* X2#12：gameOver 与 playerHP 同属顶层 let，控制台里 `gameOver = true` 改的只是
   new Function 的形参，旧实现完全没有写回通道，属静默空操作。这里补一个受控写入：
   只接受布尔值，写回真实 gameOver。respawn 成功后的复位仍由 game-loop.js 负责。 */
window.setGameOver = function (v) {
    if (typeof v !== 'boolean') return gameOver;
    gameOver = v;
    return gameOver;
};
window.getGameOver = function () { return gameOver; };