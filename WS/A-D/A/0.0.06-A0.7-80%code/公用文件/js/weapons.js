// ---------- 武器系统 ----------
const WEAPON_ICON_DIR = '../公用文件/图片/装备/武器/';

// 近战挥击命中矩形：朝向侧固定 ATK_RANGE 宽，与玩家同高
function meleeHitRect() {
    return {
        x: player.facing === 1 ? player.x + player.w : player.x - ATK_RANGE,
        y: player.y,
        w: ATK_RANGE,
        h: player.h
    };
}

// 一次近战挥击：命中敌人 → 结算伤害 → 触发武器附加效果；再单独判定 BOSS
function meleeSwing(weapon) {
    const base = getAttackDamage() + weapon.damageBonus;
    const rect = meleeHitRect();
    for (const e of enemies) {
        if (!rectCollide(rect, e)) continue;
        const dmg = weapon.modify ? weapon.modify(e, base) : base;
        Dot.deal(e, dmg);
        e.stun = STUN_DUR;
        e.hitFlash = 5;
        if (weapon.onHit) weapon.onHit(e, dmg);
        triggerPriestEffects(e, dmg);
    }
    if (boss && rectCollide(rect, boss)) {
        Dot.deal(boss, base);
        triggerPriestEffects(boss, base);
    }
    player.attacking = true;
    player.attackStart = performance.now();
    if (weapon.after) weapon.after(weapon);
}

// 生成一颗玩家方投射物：默认 12x12、水平飞行、速度 4
function spawnProjectile(extra) {
    projectiles.push(Object.assign({
        x: player.x + player.w / 2 - 6,
        y: player.y + player.h / 2 - 6,
        vx: player.facing * 4,
        vy: 0,
        w: 12,
        h: 12,
        isEnemy: false
    }, extra));
    player.attacking = true;
    player.attackStart = performance.now();
}

function meleeWeapon(id, name, icon, damageBonus, hooks) {
    return Object.assign({
        id: id,
        name: name,
        icon: WEAPON_ICON_DIR + icon,
        type: 'melee',
        damageBonus: damageBonus
    }, hooks || {}, {
        attack: function() { meleeSwing(this); }
    });
}

const WEAPONS = {
    sword: meleeWeapon('sword', '铁剑', '铁剑.png', 20),
    frostBlade: meleeWeapon('frostBlade', 'F·B 冰霜之刃', '冰霜之刃.png', 5, {
        // 命中已冰冻目标时按 FREEZE_DAMAGE_BONUS 加成
        modify: (e, base) => (e.frozenUntil > performance.now() ? Math.floor(base * (1 + FREEZE_DAMAGE_BONUS)) : base),
        onHit: (e) => {
            if (e.slowLevel < 3) {
                e.slowLevel++;
                e.slowLastDecay = performance.now();
            }
            if (Math.random() < 0.05) e.frozenUntil = performance.now() + FREEZE_DURATION * 1000;
        }
    }),
    shadowDagger: meleeWeapon('shadowDagger', '🗡️ 暗影匕首', '暗影匕首.png', 5, {
        onHit: (e) => {
            if (e.weakLevel < WEAK_MAX_LEVEL) {
                e.weakLevel++;
                e.weakLastDecay = performance.now();
            }
        }
    }),
    thunderHammer: meleeWeapon('thunderHammer', '⚡ 雷霆锤', '雷霆锤.png', 10, {
        // 10% 概率劈中当前区块内全部敌人，附加 3 级闪电
        after: () => {
            if (Math.random() >= 0.1) return;
            const chunkMinX = Math.floor((player.x + player.w / 2) / CHUNK_SIZE) * CHUNK_SIZE;
            const chunkMaxX = chunkMinX + CHUNK_SIZE;
            let hitCount = 0;
            for (const e of enemies) {
                if (e.x < chunkMinX || e.x >= chunkMaxX) continue;
                if (e.lightningLevel < 3) {
                    e.lightningLevel = 3;
                    e.lightningDuration = LIGHTNING_DECAY_INTERVAL;
                    e.lightningTimer = 0;
                    e._lastLightningUpdate = performance.now();
                    e._lastLightningDurationUpdate = performance.now();
                }
                e.hitFlash = 10;
                hitCount++;
            }
            if (hitCount > 0) showInventoryMessage(`⚡ 雷霆闪电！击中 ${hitCount} 个敌人`);
        }
    }),
    techSpear: meleeWeapon('techSpear', '⚡ 科技长矛', '科技长矛.png', 10, {
        bossMultiplier: 1.5,
        attack: function() {
            let damage = getAttackDamage() + this.damageBonus;
            if (boss) damage = Math.floor(damage * this.bossMultiplier);
            projectiles.push({
                isTechSpear: true,
                startX: player.x + player.w / 2,
                startY: player.y + player.h / 2,
                facing: player.facing,
                startTime: performance.now(),
                duration: 1000,
                damage: damage,
                hitEnemies: new Set(),
                angle: 0,
                spearLength: 40
            });
            player.attacking = true;
            player.attackStart = performance.now();
            player.lockMovement = true;
        }
    }),
    firewand: {
        id: 'firewand',
        name: '火焰法杖',
        icon: WEAPON_ICON_DIR + '火焰法杖.png',
        type: 'ranged',
        damageBonus: 0,
        attack: function() {
            spawnProjectile({
                damage: getAttackDamage() + this.damageBonus,
                isFireball: true,
                life: 120,
                hasHit: false,
                color: '#ff6600'
            });
        }
    },
    blackholeStaff: {
        id: 'blackholeStaff',
        name: '🕳️ 黑洞权杖',
        icon: WEAPON_ICON_DIR + '黑洞权杖.png',
        type: 'ranged',
        damageBonus: 0,
        attack: function() {
            const cx = player.x + player.w / 2;
            const cy = player.y + player.h / 2;
            spawnProjectile({
                x: cx - 16,
                y: cy - 16,
                w: 32,
                h: 32,
                damage: getAttackDamage() + this.damageBonus,
                isBlackhole: true,
                maxDist: 800,
                startX: cx,
                startY: cy,
                angle: 0,
                life: 200,
                hitEnemies: new Set()
            });
        }
    },
    // 复合弓无 attack：蓄力射击由主循环按 isCompound / bossMultiplier 处理
    compoundBow: {
        id: 'compoundBow',
        name: '复合弓',
        icon: WEAPON_ICON_DIR + '复合弓.png',
        type: 'ranged',
        damageBonus: 10,
        isCompound: true,
        bossMultiplier: 1.5
    }
};

let currentWeapon = null;

function equipWeapon(weaponId) {
    if (!WEAPONS[weaponId]) return false;
    currentWeapon = WEAPONS[weaponId];
    showInventoryMessage(`装备了 ${currentWeapon.name}`);
    return true;
}

window.equipWeapon = equipWeapon;
window.WEAPONS = WEAPONS;
