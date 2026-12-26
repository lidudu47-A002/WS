// ========== 存储键名（唯一来源：公用文件/js/storage-keys.js） ==========
// 优化清单第 2 条：禁止再手写存储键字符串，全部引用常量，避免键名漂移导致静默断链。
var STORAGE_KEYS = window.WS_KEYS || { USERS: 'ws_users', TOKEN: 'ws_token', PENDING_SAVE: 'ws_pending_save', SAVE: 'black_room_prison_save' };
// ========== 游客模式（guest 参数，禁用一切存档/读档） ==========
const GUEST_MODE = /[?&]guest=1/i.test(window.location.search);
window.GUEST_MODE = GUEST_MODE;
function isGuestMode() { return GUEST_MODE; }

// ---------- 游戏状态管理（压缩版） ----------

// ========== 压缩辅助常量 ==========
// 短键名映射表（仅用于压缩导出，导入时反向还原）
const KEY_MAP = {
    // 顶层
    map: 'mp', hp: 'hp', gold: 'gd', level: 'lv', exp: 'ex', kills: 'kl',
    x: 'px', y: 'py', normalAttackMult: 'nam', skillDamageMult: 'sdm',
    hasSavePoint: 'hsp', savedData: 'sd', saveVersion: 'sv',
    enemies: 'en', boss: 'bs', inventorySlots: 'is', hotbarSlots: 'hs',
    talentPoints: 'tp', learnedTalents: 'lt', achievementsUnlocked: 'au',
    totalGoldEarned: 'tge', bossDefeated: 'bd',
    hasCross: 'hc', crossProtectionAvailable: 'cpa', crossCooldownTimer: 'cct',
    hasClownMask: 'hcm', ownedPets: 'op', activePets: 'ap', currentWeapon: 'cw', petLevelMap: 'plm',
    // savedData 内部（与顶层有重叠，但以实际使用为准）
    worldX: 'wx',
    // 敌人属性
    type: 't', hp: 'h', stun: 's', lastAttack: 'la', summoned: 'sm',
    slowLevel: 'sl', slowLastDecay: 'sld', frozenUntil: 'fu', fireLevel: 'fl',
    fireLastDamage: 'fld', fireLastDecay: 'frd', controlledByPet: 'cbp',
    suspended: 'sp', suspendStartTime: 'sst', suspendTargetY: 'sty',
    suspendOriginalY: 'soy', canBeDamaged: 'cbd', hasPermanentSlow: 'hps',
    blackholeLevel: 'bhl', blackholeLastDamage: 'bld',
    lightningLevel: 'll', lightningTimer: 'ltm', lightningDuration: 'ldu',
    lightningLastDamage: 'lld', lightningLastDecay: 'llk',
    weakLevel: 'wl', weakLastDecay: 'wld',
    // boss 属性
    colors: 'cl', colorIdx: 'ci', nextTime: 'nt', interval: 'iv', speed: 'spd',
    maxHp: 'mh'
};

// 反向映射
const REV_KEY_MAP = Object.fromEntries(Object.entries(KEY_MAP).map(([long, short]) => [short, long]));

// 默认值列表（用于省略时填充）
const DEFAULTS = {
    stun: 0, summoned: false, slowLevel: 0, frozenUntil: 0, fireLevel: 0,
    controlledByPet: false, suspended: false, suspendStartTime: 0, suspendTargetY: 0, suspendOriginalY: 0,
    canBeDamaged: true, hasPermanentSlow: false, blackholeLevel: 0, lightningLevel: 0,
    lightningTimer: 0, lightningDuration: 0, weakLevel: 0,
    // 其他可能省略的字段（hp 为默认敌人血量）
    hp: 300, type: 'red', lastAttack: 0,
};

// 压缩函数：将标准对象转为压缩对象（短键名 + 省略默认值）
function compressObject(obj, defaults = {}) {
    if (Array.isArray(obj)) return obj.map(item => compressObject(item, defaults));
    if (!obj || typeof obj !== 'object') return obj;
    const compressed = {};
    for (const [key, value] of Object.entries(obj)) {
        // 忽略 undefined / null，以及等于默认值的字段
        if (value === undefined || value === null) continue;
        if (defaults.hasOwnProperty(key) && value === defaults[key]) continue;
        // 嵌套数组 / 对象递归压缩，压缩后为空的直接丢弃
        let processed = value;
        if (typeof value === 'object') {
            processed = compressObject(value, defaults);
            if (processed === undefined || processed === null) continue;
            if (Array.isArray(processed) ? processed.length === 0 : Object.keys(processed).length === 0) continue;
        }
        // 数值四舍五入到 1 位小数；结果为 0 且默认值为 0 时省略
        if (typeof processed === 'number') {
            processed = Math.round(processed * 10) / 10;
            if (processed === 0 && defaults.hasOwnProperty(key) && defaults[key] === 0) continue;
        }
        // 替换键名
        compressed[KEY_MAP[key] || key] = processed;
    }
    return compressed;
}

// 解压函数：将压缩对象还原为标准对象（长键名 + 填充默认值）
function decompressObject(obj, defaults = {}) {
    if (Array.isArray(obj)) return obj.map(item => decompressObject(item, defaults));
    if (!obj || typeof obj !== 'object') return obj;
    const decompressed = {};
    for (const [shortKey, value] of Object.entries(obj)) {
        let processed = value;
        if (typeof value === 'object') {
            processed = decompressObject(value, defaults);
            if (processed === undefined || processed === null) continue;
        }
        decompressed[REV_KEY_MAP[shortKey] || shortKey] = processed;
    }
    // 填充默认值
    for (const [key, def] of Object.entries(defaults)) {
        if (!decompressed.hasOwnProperty(key)) decompressed[key] = def;
    }
    return decompressed;
}

// ========== 存档通用辅助（本文件私有，供导出 / 读档 / 复活共用） ==========

// 当前场景名（写入存档 map 字段、决定导出文件名）
function saveMapName() {
    return (window.WS_isPrison ? window.WS_isPrison() : window.location.pathname.includes('prison')) ? 'prison' : 'black';
}

// 存档提示闪现（手动存档与导出下载共用）
function flashSaveMsg() {
    saveMsgDiv.style.display = 'block';
    setTimeout(() => saveMsgDiv.style.display = 'none', 1500);
}

// 按存档数据重建 9 格快捷栏
function fillHotbarFromSave(list) {
    hotbarSlots = new Array(HOTBAR_SIZE).fill(null);
    list.forEach((slot, i) => {
        if (i < HOTBAR_SIZE && slot) hotbarSlots[i] = { type: slot.type, count: slot.count };
    });
}

// 敌人实体重建（读档与复活共用）：withDefaults 为真时按老存档规则补齐 hp / stun / type
function createEnemyEntity(e, withDefaults) {
    const enemy = {
        x: e.x, y: e.y, w: ENEMY_W, h: ENEMY_H,
        hp: withDefaults && e.hp === undefined ? 300 : e.hp,
        stun: withDefaults ? (e.stun || 0) : e.stun,
        type: withDefaults ? (e.type || 'red') : e.type,
        lastAttack: e.lastAttack || 0,
        hitFlash: 0,
        summoned: e.summoned || false,
        slowLevel: e.slowLevel || 0,
        slowLastDecay: e.slowLastDecay || performance.now(),
        frozenUntil: e.frozenUntil || 0,
        fireLevel: e.fireLevel || 0,
        fireLastDamage: e.fireLastDamage || performance.now(),
        fireLastDecay: e.fireLastDecay || performance.now(),
        controlledByPet: e.controlledByPet || false,
        suspended: e.suspended || false,
        suspendStartTime: e.suspendStartTime || 0,
        suspendTargetY: e.suspendTargetY || 0,
        suspendOriginalY: e.suspendOriginalY || 0,
        canBeDamaged: e.canBeDamaged !== undefined ? e.canBeDamaged : true,
        hasPermanentSlow: e.hasPermanentSlow || false,
        blackholeLevel: e.blackholeLevel || 0,
        blackholeLastDamage: e.blackholeLastDamage || performance.now(),
        lightningLevel: e.lightningLevel || 0,
        lightningTimer: e.lightningTimer || 0,
        lightningDuration: e.lightningDuration || 0,
        lightningLastDamage: e.lightningLastDamage || performance.now(),
        lightningLastDecay: e.lightningLastDecay || performance.now(),
        weakLevel: e.weakLevel || 0,
        weakLastDecay: e.weakLastDecay || performance.now(),
        _lastLightningUpdate: performance.now(),
        _lastLightningDurationUpdate: performance.now()
    };
    enemy.color = enemy.type === 'red' ? '#ff0000' : BLACK_ENEMY_COLOR;
    return enemy;
}

// BOSS 实体重建：无 BOSS 数据或本场景跳过 BOSS 时返回 null
function buildBossEntity(b) {
    if (!b || (typeof wsBossShouldSkip === 'function' && wsBossShouldSkip())) return null;
    return {
        x: b.x, y: b.y, w: BOSS_SIZE, h: BOSS_SIZE,
        hp: b.hp, maxHp: b.maxHp,
        colors: b.colors || Array(16).fill('#ff0000'),
        colorIdx: b.colorIdx || 0,
        nextTime: b.nextTime || 0,
        interval: b.interval || 100,
        speed: b.speed || 0
    };
}

// 十字架 / 小丑面具状态恢复
function applySavedEquipFlags(d) {
    if (d.hasCross !== undefined) {
        window.hasCross = d.hasCross;
        window.crossProtectionAvailable = d.crossProtectionAvailable !== undefined ? d.crossProtectionAvailable : true;
        window.crossCooldownTimer = d.crossCooldownTimer || 0;
    }
    if (d.hasClownMask !== undefined) window.hasClownMask = d.hasClownMask;
}

// 角色选择与基础经验恢复
function applySavedCharacterFields(d) {
    if (d.currentCharacter !== undefined) window.currentCharacter = d.currentCharacter;
    if (d.characterUnlocked !== undefined) window.characterUnlocked = d.characterUnlocked;
    if (d.basicExp !== undefined) basicExp = d.basicExp;
    if (d.midExp !== undefined) midExp = d.midExp;
}

// 各角色等级 / 经验 / 药水加成 / 出战装备恢复
function applySavedCharacters(map) {
    if (!map) return;
    for (const [id, cd] of Object.entries(map)) {
        if (!CHARACTERS[id]) continue;
        CHARACTERS[id].level = cd.level || 1;
        CHARACTERS[id].exp = cd.exp || 0;
        CHARACTERS[id].potionAtkMult = cd.potionAtkMult || 1.0;
        CHARACTERS[id].potionSkillMult = cd.potionSkillMult || 1.0;
        CHARACTERS[id].savedWeapon = cd.savedWeapon || null;
        CHARACTERS[id].savedEquipSlots = cd.savedEquipSlots || null;
    }
}

// 宠物与当前武器恢复
function applySavedPetsAndWeapon(d) {
    if (d.ownedPets) window.ownedPets = d.ownedPets;
    if (d.petLevelMap) window.petLevelMap = d.petLevelMap;
    if (d.activePets && typeof addPet === 'function') {
        for (let p of d.activePets) addPet(p.type);
    }
    if (typeof syncPetLevels === 'function') syncPetLevels();
    if (d.currentWeapon && typeof equipWeapon === 'function') equipWeapon(d.currentWeapon);
}

// 天赋 / 成就初始化与属性重算
function initTalentAndAchievementState() {
    if (typeof initTalents === 'function') initTalents(learnedTalents, talentPoints);
    if (typeof initAchievements === 'function') initAchievements(achievementsUnlocked, totalGoldEarned, bossDefeated);
    if (typeof applyTalentEffects === 'function') applyTalentEffects();
    if (typeof updatePlayerMaxHp === 'function') updatePlayerMaxHp();
}

// 玩家运行时状态复位：投射物、相机、跳跃次数（跳跃次数由调用方按存档时点的天赋状态传入）
function resetPlayerRuntime(jumpsLeft) {
    player.vy = 0;
    player.jumpsLeft = jumpsLeft;
    projectiles = [];
    lasers = [];
    lastLaser = 0;
    cameraX = Math.max(0, Math.min(player.x - VIEW_W/2, WORLD_W - VIEW_W));
}

// ========== 以下是原有函数，但修改了 exportSave / importSaveFromObject ==========

function doSave(now) {
    if (isGuestMode()) return false;
    if (now - lastSaveTime < SAVE_COOLDOWN) return false;
    lastSaveTime = now;
    savedData = {
        hp: playerHP,
        worldX: player.x,
        gold: gold,
        exp: exp,
        level: level,
        kills: killCount,
        normalAttackMult: normalAttackMult,
        skillDamageMult: skillDamageMult,
        inventorySlots: inventorySlots.map(slot => slot ? { type: slot.type, count: slot.count } : null),
        hotbarSlots: hotbarSlots.map(slot => slot ? { type: slot.type, count: slot.count } : null),
        talentPoints: talentPoints,
        learnedTalents: learnedTalents,
        achievementsUnlocked: achievementsUnlocked,
        totalGoldEarned: totalGoldEarned,
        bossDefeated: bossDefeated,
        // 十字架
        hasCross: window.hasCross || false,
        crossProtectionAvailable: window.crossProtectionAvailable !== undefined ? window.crossProtectionAvailable : true,
        crossCooldownTimer: window.crossCooldownTimer || 0,
        // 小丑面具
        hasClownMask: window.hasClownMask || false,
        enemies: buildEnemiesSaveData(),
        boss: buildBossSaveData(),
        ownedPets: window.ownedPets || [],
        petLevelMap: window.petLevelMap || {},
        activePets: activePets ? activePets.map(p => ({ type: p.type })) : [],
        currentWeapon: currentWeapon ? currentWeapon.id : null,
        currentCharacter: window.currentCharacter || 'ava',
        characterUnlocked: window.characterUnlocked || false,
        basicExp: basicExp,
        midExp: midExp,
        characters: Object.fromEntries(Object.entries(CHARACTERS).map(([id, c]) => [id, { level: c.level, exp: c.exp, potionAtkMult: c.potionAtkMult, potionSkillMult: c.potionSkillMult, savedWeapon: c.savedWeapon, savedEquipSlots: c.savedEquipSlots }]))
    };
    hasSave = true;
    playerHP = currentMaxHp;
    flashSaveMsg();
    return true;
}

// 优化清单第 6 条：读档后敌人状态计时器重基准。
// 问题：slowLastDecay / fireLastDecay / frozenUntil 等字段以 performance.now() 为基准，
// 且随存档一起序列化；重新载入页面后 performance.now() 从 0 重新计时，
// 于是"上次衰减时刻"远大于当前时刻，减速/燃烧/闪电/黑洞状态会永久不衰减或立刻失效。
// 方案：导入存档后把这些绝对时间戳整体平移，使其中最大值对齐当前 performance.now()，
// 保留存档内的相对先后与剩余时长；不改变任何比较逻辑，也不需要更换全局时钟。
const ENEMY_TIMER_KEYS = [
    'lastAttack', 'suspendStartTime',
    'slowLastDecay', 'frozenUntil',
    'fireLastDamage', 'fireLastDecay',
    'blackholeLastDamage',
    'lightningLastDamage', 'lightningLastDecay',
    'weakLastDecay',
    '_lastLightningUpdate', '_lastLightningDurationUpdate'
];

function rebaseEnemyTimers(list) {
    if (!Array.isArray(list) || list.length === 0) return;
    const now = performance.now();
    let maxTs = 0;
    for (const it of list) {
        if (!it) continue;
        for (const k of ENEMY_TIMER_KEYS) {
            const v = it[k];
            if (typeof v === 'number' && v > maxTs) maxTs = v;
        }
    }
    if (maxTs <= 0) return;
    const delta = now - maxTs;
    // 差值过小说明时间戳本来就是本会话产生的，无需平移
    if (Math.abs(delta) < 1000) return;
    for (const it of list) {
        if (!it) continue;
        for (const k of ENEMY_TIMER_KEYS) {
            const v = it[k];
            if (typeof v === 'number' && v > 1) it[k] = v + delta;
        }
    }
}

function respawn() {
    if (!hasSave) return false;
    playerHP = savedData.hp;
    player.x = savedData.worldX;
    player.y = getGroundY();
    const triple = (typeof talentTripleJump !== 'undefined') ? talentTripleJump : false;
    gold = savedData.gold;
    exp = savedData.exp;
    level = savedData.level;
    killCount = savedData.kills;
    normalAttackMult = savedData.normalAttackMult;
    skillDamageMult = savedData.skillDamageMult;

    if (savedData.inventorySlots) {
        inventorySlots = savedData.inventorySlots.map(slot => slot ? { ...slot } : null);
    } else {
        inventorySlots = new Array(INVENTORY_SIZE).fill(null);
    }

    // 快捷栏 9 格：旧快照无该字段时保持当前快捷栏不变（复活不应清空玩家摆好的道具）
    if (savedData.hotbarSlots) fillHotbarFromSave(savedData.hotbarSlots);

    if (savedData.talentPoints !== undefined) talentPoints = savedData.talentPoints;
    if (savedData.learnedTalents) learnedTalents = savedData.learnedTalents;
    if (savedData.achievementsUnlocked) achievementsUnlocked = savedData.achievementsUnlocked;
    if (savedData.totalGoldEarned !== undefined) totalGoldEarned = savedData.totalGoldEarned;
    if (savedData.bossDefeated !== undefined) bossDefeated = savedData.bossDefeated;

    // 恢复十字架 / 小丑面具、角色选择与角色数值
    applySavedEquipFlags(savedData);
    applySavedCharacterFields(savedData);
    applySavedCharacters(savedData.characters);
    initTalentAndAchievementState();

    enemies = [];
    if (savedData.enemies) {
        savedData.enemies.forEach(eData => {
            // 过滤旧存档中自然生成的黑色敌人（black 仅允许指令生成）
            if (eData.type === 'black' && !eData.summoned) return;
            enemies.push(createEnemyEntity(eData, false));
        });
    }
    rebaseEnemyTimers(enemies);
    boss = buildBossEntity(savedData.boss);

    applySavedPetsAndWeapon(savedData);

    resetPlayerRuntime(triple ? 3 : 2);
    respawnMsgDiv.style.display = 'block';
    setTimeout(() => respawnMsgDiv.style.display = 'none', 2000);
    if (panelVisible) updatePanelUI();
    return true;
}

function canUserSave() {
    // 修复（优化清单第 1 条）：旧实现读 'ws_current_user' / 'ws_accounts'，而 auth.js 实际写入
    // 'ws_token' / 'ws_users'，两个键都不存在，函数恒返回 true，管理员"禁止存档"完全失效。
    if (window.WS_STORAGE && typeof window.WS_STORAGE.canSave === 'function') {
        return window.WS_STORAGE.canSave();
    }
    // storage-keys.js 未加载时的兜底：直接解码 ws_token 判断 canSave
    try {
        const raw = sessionStorage.getItem(STORAGE_KEYS.TOKEN);
        if (!raw) return true;
        const session = JSON.parse(decodeURIComponent(escape(atob(raw))));
        if (!session || typeof session !== 'object') return true;
        if (session.exp && session.exp < Date.now()) return true;
        return session.canSave !== false;
    } catch (e) {
        return true;
    }
}

// 优化清单第 5 条：存档带显式版本号 + 迁移钩子；导入前统一走 migrateSave，之后再逐字段赋值。
const SAVE_VERSION = 2;
function migrateSave(data) {
    if (!data || typeof data !== 'object') return data;
    let v = Number(data.saveVersion || data.v || 0) || 1;
    if (v < 2) {
        // v1 → v2：只补结构型字段（与原逻辑的空值分支等价），绝不覆写任何已有数值，避免老档被改成"重开"
        if (!Array.isArray(data.enemies)) data.enemies = [];
        if (!Array.isArray(data.inventorySlots)) data.inventorySlots = null;
        if (data.learnedTalents === undefined) data.learnedTalents = {};
        if (data.achievementsUnlocked === undefined) data.achievementsUnlocked = {};
        if (data.characters === undefined) data.characters = {};
        v = 2;
    }
    data.saveVersion = v;
    return data;
}

// ========== X2#9：读档场景一致性校验 ==========
// 存档里记录了所属场景（map: 'black' / 'prison'）。若与当前页面场景不一致，
// 只把玩家坐标重置到本场景出生点；等级 / 金币 / 生命 / 背包 / 装备 / 天赋等角色数据
// 全部原样保留。禁止清档、禁止删除存档键；旧档没有 map 字段时视为一致，不做任何处理。
const WS_SCENE_SPAWN_X = 50;   // 与 load=black 跨场景进入时的出生坐标保持一致
function wsCurrentSceneName() {
    try {
        if (typeof window.WS_isPrison === 'function') return window.WS_isPrison() ? 'prison' : 'black';
        if (window.WS_SCENE_ID) return String(window.WS_SCENE_ID).toLowerCase() === 'prison' ? 'prison' : 'black';
        return window.location.pathname.includes('prison') ? 'prison' : 'black';
    } catch (e) {
        return 'black';
    }
}
function wsSceneMatchesSave(data) {
    if (!data || typeof data !== 'object') return true;
    if (data.map === undefined || data.map === null || data.map === '') return true;   // 旧档无该字段 → 视为一致
    const raw = String(data.map).toLowerCase();
    const savedMap = (raw === 'prison' || raw === 'jail' || raw === 'blackroom') ? (raw === 'blackroom' ? 'black' : raw) : raw;
    const cur = wsCurrentSceneName();
    if (savedMap === cur) return true;

    // 场景不一致：仅重置坐标到本场景出生点，其余数据不动
    player.x = WS_SCENE_SPAWN_X;
    player.y = getGroundY();
    try { cameraX = Math.max(0, Math.min(player.x - VIEW_W / 2, WORLD_W - VIEW_W)); } catch (e) { }
    window.__wsSceneMismatch = { saved: savedMap, current: cur };
    wsLog('[存档] 场景不一致（存档=' + savedMap + '，当前=' + cur + '），已重置到本场景出生点，角色数据保留');
    try { if (typeof showToast === 'function') showToast('存档来自另一场景，已回到本场景出生点'); } catch (e) { }
    return false;
}

// ========== 存档编解码器（3.1 拆分：读档侧）==========
// 只做结构化重排：入口负责解压与迁移，六个子函数按原实现的字段写入顺序依次执行；
// 判定条件、默认值、字段名与存档 JSON 结构均未改动，importSaveFromObject 的签名与全局可见性保持不变。
function importSaveFromObject(saveObj) {
    if (isGuestMode()) return;
    // 检测是否为压缩格式（如果存在短键名如 'mp', 'hp' 等）
    // 我们通过检查是否有 'mp' 键且没有 'map' 键来判断（因为压缩后 map 变为 mp）
    const isCompressed = (saveObj.mp !== undefined && saveObj.map === undefined);

    let data = saveObj;
    if (isCompressed) {
        // 解压整个对象
        data = decompressObject(saveObj, {});
        // 需要手动处理一些嵌套的默认值（因为 decompressObject 只处理一层默认值，但敌人内部的默认值需单独处理）
        // 但我们在解压时没有指定敌人默认值，所以之后在读取敌人时再填充
    }
    // 统一迁移：老档（无版本号）补结构字段后再赋值
    data = migrateSave(data);

    importSaveCoreStats(data);
    importSaveInventory(data);
    importSaveProgress(data);
    importSaveEquipment(data);
    importSaveEnemies(data);
    importSaveBoss(data);
    importSaveRuntimeTail();
}

// 读档 1/6：核心数值、场景一致性校验与存档点数据
function importSaveCoreStats(data) {
    // 正常解析 data
    playerHP = data.hp;
    gold = data.gold;
    level = data.level;
    exp = data.exp;
    killCount = data.kills;
    player.x = data.x;
    player.y = data.y;
    // X2#9：场景不一致时只重置坐标到本场景出生点，角色数据（等级/金币/生命/背包/装备/天赋）完整保留
    wsSceneMatchesSave(data);
    normalAttackMult = data.normalAttackMult || 1.0;
    skillDamageMult = data.skillDamageMult || 1.0;
    hasSave = data.hasSavePoint || false;
    if (hasSave && data.savedData) {
        // 如果 savedData 也是压缩的，解压它
        if (data.savedData.mp !== undefined) {
            savedData = decompressObject(data.savedData, {});
        } else {
            savedData = data.savedData;
        }
    }
}

// 读档 2/6：背包格与快捷栏
function importSaveInventory(data) {
    if (data.inventorySlots) {
        inventorySlots = data.inventorySlots.map(slot => slot ? { type: slot.type, count: slot.count } : null);
    } else {
        inventorySlots = new Array(INVENTORY_SIZE).fill(null);
    }

    // 快捷栏 9 格：读旧档（无该字段）不报错，按空 9 格初始化
    hotbarSlots = new Array(HOTBAR_SIZE).fill(null);
    if (Array.isArray(data.hotbarSlots)) fillHotbarFromSave(data.hotbarSlots);
}

// 读档 3/6：天赋、成就、累计金币与角色数据
function importSaveProgress(data) {
    if (data.talentPoints !== undefined) talentPoints = data.talentPoints;
    if (data.learnedTalents) learnedTalents = data.learnedTalents;
    if (data.achievementsUnlocked) achievementsUnlocked = data.achievementsUnlocked;
    if (data.totalGoldEarned !== undefined) totalGoldEarned = data.totalGoldEarned;
    if (data.bossDefeated !== undefined) bossDefeated = data.bossDefeated;

    // 角色系统恢复
    applySavedCharacterFields(data);
    applySavedCharacters(data.characters);
}

// 读档 4/6：装备（十字架/小丑面具）、宠物、武器与天赋初始化
function importSaveEquipment(data) {
    // 十字架 / 小丑面具、宠物与武器、天赋与成就初始化
    applySavedEquipFlags(data);
    applySavedPetsAndWeapon(data);
    initTalentAndAchievementState();
}

// 读档 5/6：敌人实体重建（含压缩敌人解压、默认值填充与计时器重定基）
function importSaveEnemies(data) {
    // 导入敌人
    enemies = [];
    if (data.enemies) {
        data.enemies.forEach(eData => {
            // 压缩敌人（带短键 t）先解压，再按老档规则填充默认值
            const e = eData.t !== undefined ? decompressObject(eData, DEFAULTS) : eData;
            enemies.push(createEnemyEntity(e, true));
        });
    }
    rebaseEnemyTimers(enemies);
}

// 读档 6/6：BOSS 实体重建
function importSaveBoss(data) {
    const b = data.boss;
    if (b && b.cl !== undefined) {
        boss = buildBossEntity(decompressObject(b, {}));
    } else {
        boss = buildBossEntity(b);
    }
}

// 读档收尾：玩家运行时状态复位、清空投射物、相机与面板刷新
function importSaveRuntimeTail() {
    let triple = (typeof talentTripleJump !== 'undefined') ? talentTripleJump : false;
    resetPlayerRuntime(triple ? 3 : 2);
    updatePanelUI();
}


// ========== 存档编解码器（3.1 拆分：导出侧）==========
// 导出入口：权限校验后按"组装对象 → 压缩 → 触发下载"三步执行，与原 exportSave 语句顺序一致；
// 生成的存档 JSON 字段与层级完全不变，exportSave 的签名与全局可见性保持不变。
function exportSave() {
    if (isGuestMode()) {
        showToast('游客模式无法存档');
        return;
    }
    if (!canUserSave()) {
        showToast('管理员已禁止你使用存档功能');
        return;
    }
    // 构建标准对象（与之前相同）
    const saveObj = buildSaveObject();
    const compressed = compressSaveObject(saveObj);
    downloadSaveFile(compressed);
}

// 导出 1/4：敌人序列化为存档字段
function buildEnemiesSaveData() {
    return enemies.map(e => ({
        x: e.x, y: e.y, type: e.type, hp: e.hp, stun: e.stun, lastAttack: e.lastAttack,
        summoned: e.summoned || false,
        slowLevel: e.slowLevel, slowLastDecay: e.slowLastDecay,
        frozenUntil: e.frozenUntil, fireLevel: e.fireLevel,
        fireLastDamage: e.fireLastDamage, fireLastDecay: e.fireLastDecay,
        controlledByPet: e.controlledByPet, suspended: e.suspended,
        suspendStartTime: e.suspendStartTime, suspendTargetY: e.suspendTargetY,
        suspendOriginalY: e.suspendOriginalY, canBeDamaged: e.canBeDamaged,
        hasPermanentSlow: e.hasPermanentSlow,
        blackholeLevel: e.blackholeLevel, blackholeLastDamage: e.blackholeLastDamage,
        lightningLevel: e.lightningLevel, lightningTimer: e.lightningTimer,
        lightningDuration: e.lightningDuration, lightningLastDamage: e.lightningLastDamage,
        lightningLastDecay: e.lightningLastDecay,
        weakLevel: e.weakLevel, weakLastDecay: e.weakLastDecay
    }));
}

// 导出 2/4：BOSS 序列化（无 BOSS 时为 null）
function buildBossSaveData() {
    let bossData = null;
    if (boss) {
        bossData = {
            x: boss.x, y: boss.y, hp: boss.hp, maxHp: boss.maxHp,
            colors: boss.colors, colorIdx: boss.colorIdx, nextTime: boss.nextTime,
            interval: boss.interval, speed: boss.speed
        };
    }
    return bossData;
}

// 导出 3/4：组装完整存档对象
function buildSaveObject() {
    const enemiesData = buildEnemiesSaveData();
    const bossData = buildBossSaveData();
    const saveObj = {
        map: (window.WS_isPrison ? window.WS_isPrison() : window.location.pathname.includes('prison')) ? 'prison' : 'black',
        hp: playerHP, gold, level, exp, kills: killCount,
        x: player.x, y: player.y,
        normalAttackMult, skillDamageMult,
        saveVersion: SAVE_VERSION,
        hasSavePoint: hasSave,
        savedData: hasSave ? savedData : null,
        enemies: enemiesData,
        boss: bossData,
        inventorySlots: inventorySlots.map(slot => slot ? { type: slot.type, count: slot.count } : null),
        hotbarSlots: hotbarSlots.map(slot => slot ? { type: slot.type, count: slot.count } : null),
        talentPoints, learnedTalents, achievementsUnlocked, totalGoldEarned, bossDefeated,
        hasCross: window.hasCross || false,
        crossProtectionAvailable: window.crossProtectionAvailable !== undefined ? window.crossProtectionAvailable : true,
        crossCooldownTimer: window.crossCooldownTimer || 0,
        hasClownMask: window.hasClownMask || false,
        ownedPets: window.ownedPets,
        petLevelMap: window.petLevelMap || {},
        activePets: activePets ? activePets.map(p => ({ type: p.type })) : [],
        currentWeapon: currentWeapon ? currentWeapon.id : null,
        currentCharacter: window.currentCharacter || 'ava',
        characterUnlocked: window.characterUnlocked || false,
        basicExp: basicExp,
        midExp: midExp,
        characters: Object.fromEntries(Object.entries(CHARACTERS).map(([id, c]) => [id, { level: c.level, exp: c.exp, potionAtkMult: c.potionAtkMult, potionSkillMult: c.potionSkillMult, savedWeapon: c.savedWeapon, savedEquipSlots: c.savedEquipSlots }]))
    };
    return saveObj;
}

// 导出 4/4：压缩存档（顶层 → savedData → 每只敌人）并触发下载
function compressSaveObject(saveObj) {
    // 顶层先压一次，savedData 与单只敌人的默认值字典不同，需各自用对应 defaults 再压一次
    const compressed = compressObject(saveObj, {});
    if (compressed.sd) compressed.sd = compressObject(saveObj.savedData, {});
    if (compressed.en) compressed.en = compressed.en.map(en => compressObject(en, DEFAULTS));
    return compressed;
}

function downloadSaveFile(compressed) {
    // 生成 JSON 字符串
    const jsonStr = JSON.stringify(compressed, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = saveMapName() === 'prison' ? 'prison_save.json' : 'black_room_save.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    flashSaveMsg();
}

function importSave(file) {
    if (isGuestMode()) {
        showToast('游客模式无法读档');
        return;
    }
    if (!canUserSave()) {
        showToast('管理员已禁止你使用存档功能');
        return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const saveObj = JSON.parse(e.target.result);
            importSaveFromObject(saveObj);
            loadMsgDiv.style.display = 'block';
            setTimeout(() => loadMsgDiv.style.display = 'none', 2000);
        } catch (err) {
            showToast('存档损坏');
        }
    };
    reader.readAsText(file);
}

function triggerLoad() {
    if (isGuestMode()) {
        showToast('游客模式无法读档');
        return;
    }
    if (!canUserSave()) {
        showToast('管理员已禁止你使用存档功能');
        return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = (e) => {
        if (e.target.files[0]) importSave(e.target.files[0]);
    };
    input.click();
}

// ========== 修改 initFromURL 以支持 load=pending ==========
function initFromURL() {
    if (isGuestMode()) { updatePanelUI(); return; }
    const urlParams = new URLSearchParams(window.location.search);
    const dataParam = urlParams.get('data');
    const loadParam = urlParams.get('load');

    if (dataParam) {
        try {
            const decoded = JSON.parse(atob(dataParam));
            // 假设 dataParam 是旧格式（未压缩），直接使用
            importSaveFromObject(decoded);
        } catch(e) {}
    }

    // 处理 load=pending（从 localStorage 读取）
    if (loadParam === 'pending') {
        const pendingData = wsSafeGet(STORAGE_KEYS.PENDING_SAVE);
        if (pendingData) {
            try {
                const saveObj = JSON.parse(pendingData);
                importSaveFromObject(saveObj);
                wsSafeRemove(STORAGE_KEYS.PENDING_SAVE);
                loadMsgDiv.style.display = 'block';
                setTimeout(() => loadMsgDiv.style.display = 'none', 2000);
                wsLog('[地图] 已从 localStorage 加载存档');
            } catch(e) {
                console.warn('[地图] 从 localStorage 恢复存档失败', e);
            }
        } else {
            console.warn('[地图] 未找到待加载的存档数据');
        }
    }

    // 处理 load=black（从黑屋转到监狱）
    if (loadParam === 'black') {
        const saved = wsSafeGet(STORAGE_KEYS.SAVE);
        if (saved) {
            try {
                const saveObj = JSON.parse(saved);
                importSaveFromObject(saveObj);
                if ((window.WS_isPrison ? window.WS_isPrison() : window.location.pathname.includes('prison'))) {
                    player.x = 50;
                    player.y = getGroundY();
                    cameraX = 0;
                    updateCam();
                }
                loadMsgDiv.style.display = 'block';
                setTimeout(() => loadMsgDiv.style.display = 'none', 2000);
                wsLog('[地图] 已从黑屋存档恢复数据');
            } catch(e) {
                console.warn('[地图] 从黑屋恢复存档失败', e);
            }
        } else {
            console.warn('[地图] 未找到黑屋存档数据');
        }
    }

    // 兼容旧版 Base64 解码
    if (loadParam && loadParam !== 'pending' && loadParam !== 'black') {
        try {
            const jsonStr = decodeURIComponent(escape(window.atob(loadParam)));
            const saveObj = JSON.parse(jsonStr);
            importSaveFromObject(saveObj);
            loadMsgDiv.style.display = 'block';
            setTimeout(() => loadMsgDiv.style.display = 'none', 2000);
        } catch(e) {}
    }

    updatePanelUI();
}

// 导出当前状态到 localStorage（供黑屋和监狱共用）
function exportSaveToLocalStorage() {
    if (isGuestMode()) return;
    // 与导出下载共用同一份存档对象（exportSaveToLocalStorage 额外带上相机位置）
    const saveObj = buildSaveObject();
    saveObj.cameraX = cameraX;
    // X1 P-11：存档写入必须自带异常捕获。配额超限 / 隐私模式禁用 storage 时 setItem 会抛错，
    // 旧实现裸调用会让异常沿调用链冒泡（调用点在 game-loop.js 的自动存档与手动存档），
    // 表现为“点了存档没反应、控制台一条报错”。此处与 newbie.js / tutorial.js / settings.js /
    // touch-common.js / console-ui.js 的写入点保持同一风格：捕获 + 提示，不中断游戏循环。
    try {
        wsSafeSet(STORAGE_KEYS.SAVE, JSON.stringify(saveObj));
    } catch (e) {
        console.warn('[存档] 写入失败', e);
        try {
            if (typeof showToast === 'function') showToast('存档写入失败，请清理浏览器存储空间');
        } catch (ignore) { }
    }
}