// ---------- 宠物系统 ----------
window.ownedPets = window.ownedPets || [];
let activePets = [];
window.activePets = activePets;
window.petLevelMap = window.petLevelMap || {};
window.MAX_PET_LEVEL = 20;
window.PET_UPGRADE_MAP = { monkey: 'banana', point618: 'geometry', xiaoe: 'geometry', horror: 'eyeball' };

// 宠物坐标硬边界：x 限制在 [0, WORLD_W-32]，y 限制在 [20, WORLD_H-32]
const limitPetX = (v) => Math.min(Math.max(0, v), WORLD_W - 32);
const limitPetY = (v) => Math.min(Math.max(20, v), WORLD_H - 32);

// 宠物实例的标量默认值（数组/对象字段在构造函数内单独初始化，避免多宠物共享引用）
const PET_DEFAULTS = {
    x: 0,
    y: 0,
    isMoving: false,
    moveTargetX: 0,
    moveTargetY: 0,
    moveSpeed: 3,
    facing: 1,
    _easeInit: false,
    attackCooldown: 0,
    skillActive: false,
    skillStartTime: 0,
    controllingEnemy: null,
    killCount: 0,
    smallBlackhole: null,
    largeBlackhole: null,
    horrorLastDamage: 0,
    blackholeFrame: 0,
    lastBlackholeTime: 0,
    eState: 'idle',
    eTargetEnemy: null,
    eSlashStartTime: 0,
    eMoveStartX: 0,
    eMoveStartY: 0,
    eReturnSpeed: 4.5   // 玩家速度 2.8 * 1.6 ≈ 4.5
};

class Pet {
    constructor(type, data) {
        Object.assign(this, PET_DEFAULTS);
        this.type = type;
        this.name = data.name;
        this.icon = data.icon;
        this.activeTriangles = [];
        this.bodies = [];
        const lv = (window.petLevelMap && window.petLevelMap[type]) || 1;
        this.level = lv;
        this.levelBonus = lv - 1;
        this.blackholeDurationBonus = Math.min(2000, Math.floor((lv - 1) / 5) * 500);
        this.bounceBonus = Math.min(0.04, Math.floor((lv - 1) / 5) * 0.01);
        this.updateFunc = data.update;
        this.updateSkillFunc = data.updateSkill;
        this.resetSkillFunc = data.resetSkill;
        this.drawFunc = data.draw;
        ['startSkill', 'updateSkillMonkey', 'resetSkillMonkey', 'onKill', 'throwBodies', 'updateBlackholes'].forEach((k) => {
            if (data[k]) this[k] = data[k].bind(this);
        });
        if (data.init) data.init(this);
    }
}

// ---------- 宠物通用工具 ----------
// 顺滑跟随：所有宠物统一用缓动逼近目标点（避免瞬移/抖动，帧率自适应）
function petEaseTo(pet, tx, ty) {
    if (!pet._easeInit) {
        pet.x = tx;
        pet.y = ty;
        pet._easeInit = true;
        return;
    }
    const k = 0.3;
    pet.x += (tx - pet.x) * k;
    pet.y += (ty - pet.y) * k;
    if (Math.abs(tx - pet.x) < 0.15) pet.x = tx;
    if (Math.abs(ty - pet.y) < 0.15) pet.y = ty;
}

// 跟随玩家：按相对玩家的偏移量缓动到位，并夹到世界边界内
function petFollow(pet, offsetX, offsetY) {
    petEaseTo(pet, player.x + player.w / 2 - 16 + offsetX, player.y + offsetY);
    pet.x = limitPetX(pet.x);
    pet.y = limitPetY(pet.y);
}

// 索敌：在 cx/cy 周围 maxRange 方形范围内取最近的存活敌人，skip 用于跳过特定目标
function findClosestEnemy(cx, cy, maxRange, skip) {
    let best = null;
    let minDist = Infinity;
    for (const e of enemies) {
        if (e.hp <= 0) continue;
        if (skip && skip(e)) continue;
        const dx = (e.x + e.w / 2) - cx;
        if (Math.abs(dx) > maxRange) continue;
        const dy = (e.y + e.h / 2) - cy;
        if (Math.abs(dy) > maxRange) continue;
        const dist = Math.hypot(dx, dy);
        if (dist < minDist) {
            minDist = dist;
            best = e;
        }
    }
    return best;
}

// 宠物造成伤害：统一打伤害 + 受击闪白，showNumber 时补飘字
function dealPetDamage(enemy, damage, showNumber) {
    Dot.deal(enemy, damage);
    enemy.hitFlash = 5;
    if (!showNumber || typeof damageNumbers === 'undefined') return;
    damageNumbers.push({
        x: enemy.x + enemy.w / 2,
        y: enemy.y - 15,
        damage: damage,
        timer: 60
    });
}

// 优化 4.4：32×32 精灵切图贴图缓存。
// 各宠物 icon 都是固定尺寸 PNG，每帧被缩放到 32×32 采样；这里按 dpr 预缩放成一张
// 位图缓存，主循环只做一次 1:1 drawImage。缓存键含图片地址与源尺寸（内容版本），
// dpr 变化或 resize 后由 WSStatic 整池作废重建。gif 动画帧不参与缓存以免冻结动画。
function petSpriteTexture(img) {
    if (!window.WSStatic || !img || !img.complete || !img.naturalWidth) return null;
    const src = img.currentSrc || img.src || '';
    if (/\.gif(\?|$)/i.test(src)) return null;
    const key = 'pet:' + src + ':' + img.naturalWidth + 'x' + img.naturalHeight + ':32';
    try {
        return window.WSStatic.sprite(key, img, img.naturalWidth, img.naturalHeight, 32, 32);
    } catch (e) {
        return null;
    }
}

// 左右翻转：按 pet.facing 水平镜像绘制（facing=-1 朝左）
function drawPetSprite(pet, img, px, py) {
    const dir = pet.facing === -1 ? -1 : 1;
    const tex = petSpriteTexture(img);
    if (!tex) {
        if (dir === 1) {
            ctx.drawImage(img, px, py, 32, 32);
        } else {
            ctx.save();
            ctx.translate(px + 16, py);
            ctx.scale(-1, 1);
            ctx.drawImage(img, -16, 0, 32, 32);
            ctx.restore();
        }
        return;
    }
    if (dir === 1) {
        ctx.drawImage(tex.cv, px, py, tex.w, tex.h);
        return;
    }
    ctx.save();
    ctx.translate(px + 16, py);
    ctx.scale(-1, 1);
    ctx.drawImage(tex.cv, -16, 0, tex.w, tex.h);
    ctx.restore();
}

// 公共绘制工具：精灵就绪则按朝向绘制，否则回落为占位方块 + 文字标记（原各宠物 draw 内重复的样板段）
function drawPetSpriteOrPlaceholder(pet, px, py, bgColor, label, labelDx) {
    const img = getCachedImage(pet.icon);
    if (img.complete && img.naturalWidth > 0) {
        drawPetSprite(pet, img, px, py);
        return;
    }
    ctx.fillStyle = bgColor;
    ctx.fillRect(px, py, 32, 32);
    ctx.fillStyle = '#fff';
    ctx.font = '12px monospace';
    ctx.fillText(label, px + labelDx, py + 20);
}

// 黑洞：贴图（缺图时黑块）+ 旋转光环
function drawPetBlackhole(bh, size, radius, color, lineWidth, angle) {
    const img = getCachedImage('../公用文件/图片/宠物/其他/黑洞.gif');
    const x = bh.x - cameraX;
    const y = bh.y;
    if (img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, x, y, size, size);
    } else {
        ctx.fillStyle = '#000';
        ctx.fillRect(x, y, size, size);
    }
    ctx.save();
    ctx.translate(x + size / 2, y + size / 2);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
    ctx.restore();
}

// 黑洞减速分区：由近到远依次是 level 3 / 2 / 1
const SMALL_BH_BANDS = [[64, 1]];
const LARGE_BH_BANDS = [[200, 3], [400, 2], [500, 1]];

// 按距离给范围内敌人打黑洞减速等级；离开范围且本宠是唯一来源时清除
function tickBlackhole(bh, size, bands, resetOnLeave) {
    const cx = bh.x + size / 2;
    const cy = bh.y + size / 2;
    for (const e of enemies) {
        const dx = (e.x + e.w / 2) - cx;
        const dy = (e.y + e.h / 2) - cy;
        const dist = Math.hypot(dx, dy);
        const band = bands.find((b) => dist < b[0]);
        if (band) {
            e.blackholeLevel = band[1];
            e.blackholeSrc = 'pet';
            e.hasPermanentSlow = true;
        } else if (resetOnLeave(e) && !e.hasPermanentSlowFromOther) {
            e.hasPermanentSlow = false;
            e.blackholeLevel = 0;
            e.blackholeSrc = null;
        }
    }
}

const PET_DEFS = {
    // ---------- Monkey 宠物 ----------
    monkey: {
        name: 'Monkey',
        icon: '../公用文件/图片/宠物/宠物样式/monkey.png',
        init: (pet) => {
            pet.killCount = 0;
            pet.smallBlackhole = null;
            pet.largeBlackhole = null;
            pet.bodies = [];
        },
        update: (pet, now) => {
            if (pet.attackCooldown > 0) pet.attackCooldown--;
            petFollow(pet, -40, -20);
            if (pet.skillActive || pet.attackCooldown > 0) return;
            const closest = findClosestEnemy(player.x + player.w / 2, player.y + player.h / 2, 200, (e) => e.controlledByPet);
            if (!closest || !pet.startSkill) return;
            pet.startSkill(closest);
            pet.attackCooldown = 180;
        },
        startSkill: function(enemy) {
            this.skillActive = true;
            this.skillStartTime = performance.now();
            this.controllingEnemy = enemy;
            enemy.controlledByPet = true;
            enemy.suspended = true;
            enemy.suspendStartTime = performance.now();
            enemy.suspendTargetY = 297;
            enemy.suspendOriginalY = enemy.y;
            enemy.canBeDamaged = false;
        },
        updateSkillMonkey: function(pet, now) {
            if (!pet.skillActive) return;
            const enemy = pet.controllingEnemy;
            if (!enemy || enemy.hp <= 0) {
                pet.resetSkillMonkey(pet);
                return;
            }
            const elapsed = (now - pet.skillStartTime) / 1000;
            if (elapsed < 0.8) {
                const t = elapsed / 0.8;
                enemy.y = enemy.suspendOriginalY + (enemy.suspendTargetY - enemy.suspendOriginalY) * t;
                return;
            }
            if (elapsed < 1.0) {
                enemy.y = enemy.suspendTargetY;
                return;
            }
            dealPetDamage(enemy, 10 + (level - 1) * 5 + pet.levelBonus, true);
            enemy.y = enemy.suspendOriginalY;
            pet.resetSkillMonkey(pet);
        },
        resetSkillMonkey: function(pet) {
            const e = pet.controllingEnemy;
            if (e) {
                e.controlledByPet = false;
                e.suspended = false;
                e.canBeDamaged = true;
                if (e.y === e.suspendTargetY && e.suspendOriginalY) e.y = e.suspendOriginalY;
            }
            pet.skillActive = false;
            pet.controllingEnemy = null;
            pet.isMoving = false;
        },
        onKill: function(pet, enemyX, enemyY, enemyMaxHp) {
            pet.killCount++;
            if (pet.killCount >= 30 && !pet.largeBlackhole) {
                pet.largeBlackhole = {
                    x: player.x + player.w / 2 - 64,
                    y: player.y - 200,
                    startTime: performance.now(),
                    duration: 10000 + pet.blackholeDurationBonus,
                    bodies: []
                };
                return;
            }
            if (pet.killCount % 5 !== 0 || pet.smallBlackhole) return;
            pet.smallBlackhole = {
                x: enemyX - 32,
                y: enemyY - 32,
                startTime: performance.now(),
                duration: 5000 + pet.blackholeDurationBonus,
                bodies: []
            };
        },
        updateBlackholes: function(pet, now) {
            const small = pet.smallBlackhole;
            if (small) {
                if (now - small.startTime >= small.duration) {
                    pet.throwBodies(pet, small.x + 32, small.y + 32);
                    pet.smallBlackhole = null;
                } else {
                    tickBlackhole(small, 64, SMALL_BH_BANDS, (e) => e.blackholeLevel === 1);
                }
            }
            const large = pet.largeBlackhole;
            if (!large) return;
            if (now - large.startTime >= large.duration) {
                pet.throwBodies(pet, large.x + 64, large.y + 64);
                pet.largeBlackhole = null;
                return;
            }
            tickBlackhole(large, 128, LARGE_BH_BANDS, (e) => !!e.blackholeLevel);
        },
        throwBodies: function(pet, centerX, centerY) {
            const bh = pet.smallBlackhole || pet.largeBlackhole;
            const bodies = bh ? bh.bodies : [];
            if (bodies.length === 0) return;
            const closest = findClosestEnemy(centerX, centerY, Infinity);
            if (closest) {
                let totalDamage = 0;
                for (const body of bodies) totalDamage += body.hp * 0.1 * level;
                dealPetDamage(closest, Math.floor(totalDamage), true);
            }
            bodies.length = 0;
        },
        draw: (pet) => {
            const px = pet.x - cameraX;
            drawPetSpriteOrPlaceholder(pet, px, pet.y, '#8B4513', '🐒', 8);
            const now = performance.now();
            if (!pet.lastBlackholeTime) pet.lastBlackholeTime = now;
            if (now - pet.lastBlackholeTime >= 200) {
                pet.blackholeFrame = (pet.blackholeFrame + 1) % 36;
                pet.lastBlackholeTime = now;
            }
            const angleStep = (pet.blackholeFrame * 10) * Math.PI / 180;
            if (pet.smallBlackhole) drawPetBlackhole(pet.smallBlackhole, 64, 36, 'rgba(255, 100, 50, 0.6)', 3, angleStep);
            if (pet.largeBlackhole) drawPetBlackhole(pet.largeBlackhole, 128, 70, 'rgba(255, 200, 100, 0.8)', 5, -angleStep);
        }
    },
    // ---------- 0.618 宠物 ----------
    point618: {
        name: '0.618',
        icon: '../公用文件/图片/宠物/宠物样式/0.618.png',
        init: (pet) => {
            pet.attackCooldown = 0;
            pet.activeTriangles = [];
        },
        update: (pet, now) => {
            if (pet.attackCooldown > 0) pet.attackCooldown--;
            petFollow(pet, 0, -60);
            if (pet.attackCooldown > 0) return;
            const closest = findClosestEnemy(player.x + player.w / 2, player.y + player.h / 2, 200);
            if (!closest) {
                pet.attackCooldown = 30;
                return;
            }
            const isBouncing = Math.random() < (0.05 + pet.bounceBonus);
            pet.activeTriangles.push({
                target: closest,
                x: player.x + player.w / 2,
                y: player.y - 10,
                angle: Math.atan2(closest.y + closest.h / 2 - (player.y - 10), closest.x + closest.w / 2 - (player.x + player.w / 2)),
                travelDist: 0,
                hitSet: new Set(),
                isBouncing: isBouncing,
                bounceCount: 0
            });
            if (pet.activeTriangles.length > 5) pet.activeTriangles.shift();
            pet.attackCooldown = isBouncing ? 180 : 120;
        },
        updateSkill: function(pet, now) {
            const speed = 8;
            for (let i = 0; i < pet.activeTriangles.length; i++) {
                const t = pet.activeTriangles[i];
                t.x += Math.cos(t.angle) * speed;
                t.y += Math.sin(t.angle) * speed;
                t.travelDist += speed;
                if (t.isBouncing) {
                    let bounced = false;
                    if (t.y <= 0 || t.y >= WORLD_H) {
                        t.y = t.y <= 0 ? 0 : WORLD_H;
                        t.angle = -t.angle;
                        bounced = true;
                    }
                    if (!bounced && (t.x <= 0 || t.x >= WORLD_W)) {
                        t.x = t.x <= 0 ? 0 : WORLD_W;
                        t.angle = Math.PI - t.angle;
                        bounced = true;
                    }
                    if (bounced) {
                        t.bounceCount++;
                        if (t.bounceCount >= 30) {
                            pet.activeTriangles.splice(i, 1);
                            i--;
                            continue;
                        }
                    }
                } else if (t.y <= 0 || t.y >= WORLD_H || t.travelDist >= 800) {
                    pet.activeTriangles.splice(i, 1);
                    i--;
                    continue;
                }
                const rect = { x: t.x - 8, y: t.y - 8, w: 16, h: 16 };
                for (const e of enemies) {
                    if (e.hp <= 0) continue;
                    if (!rectCollide(rect, e)) continue;
                    if (t.isBouncing) {
                        dealPetDamage(e, 5 + (level - 1) + pet.levelBonus, false);
                    } else if (!t.hitSet.has(e)) {
                        const dmg = (e === t.target) ? 10 + (level - 1) * 2 + pet.levelBonus : 5 + (level - 1) + pet.levelBonus;
                        dealPetDamage(e, dmg, false);
                        t.hitSet.add(e);
                    }
                }
                if (t.x < -100 || t.x > WORLD_W + 100 || t.y < -100 || t.y > WORLD_H + 100) {
                    pet.activeTriangles.splice(i, 1);
                    i--;
                }
            }
        },
        draw: (pet) => {
            drawPetSpriteOrPlaceholder(pet, pet.x - cameraX, pet.y, '#8B4513', '0.618', 4);
            for (const t of pet.activeTriangles) {
                ctx.save();
                ctx.translate(t.x - cameraX, t.y);
                ctx.rotate(t.angle);
                ctx.beginPath();
                ctx.moveTo(18, 0);
                ctx.lineTo(-6, -6);
                ctx.lineTo(-6, 6);
                ctx.closePath();
                ctx.fillStyle = '#ffffff';
                ctx.fill();
                ctx.restore();
            }
        }
    },
    // ---------- Horror 宠物 ----------
    horror: {
        name: 'Horror',
        icon: '../公用文件/图片/宠物/宠物样式/horror.png',
        init: (pet) => {
            pet.horrorLastDamage = performance.now();
        },
        update: (pet, now) => {
            petFollow(pet, -50, -40);
            if (now - pet.horrorLastDamage < 5000) return;
            const damage = 5 + (level - 1) * 5;
            for (const e of enemies) {
                if (e.hp <= 0) continue;
                dealPetDamage(e, damage, false);
                e.hasPermanentSlow = true;
            }
            pet.horrorLastDamage = now;
        },
        draw: (pet) => {
            drawPetSpriteOrPlaceholder(pet, pet.x - cameraX, pet.y, '#2c2c2c', 'H', 12);
        }
    },
    // ---------- 小e 宠物 ----------
    xiaoe: {
        name: '小e',
        icon: '../公用文件/图片/宠物/宠物样式/小e.png',
        init: (pet) => {
            pet.eState = 'idle';
            pet.eTargetEnemy = null;
            pet.eSlashStartTime = 0;
            pet.attackCooldown = 0;
            pet.eReturnSpeed = 4.5;   // 玩家速度 2.8 * 1.6 ≈ 4.5
        },
        update: (pet, now) => {
            // 玩家面前的待机锚点（随朝向左右切换）
            const homeX = limitPetX(player.x + player.w / 2 - 16 + (player.facing === 1 ? 50 : -50));
            const homeY = limitPetY(player.y + player.h / 2 - 16);
            if (pet.eState === 'idle') {
                if (pet.attackCooldown > 0) pet.attackCooldown--;
                pet.moveTargetX = homeX;
                pet.moveTargetY = homeY;
                pet.isMoving = true;
                pet.currentSpeed = pet.moveSpeed;
                if (pet.attackCooldown > 0) return;
                const closest = findClosestEnemy(player.x + player.w / 2, player.y + player.h / 2, 300);
                if (!closest) return;
                // 目标位置：敌人靠近玩家的一侧
                const nearRight = (closest.x + closest.w / 2) > (player.x + player.w / 2);
                pet.eTargetEnemy = closest;
                pet.eState = 'movingToEnemy';
                pet.moveTargetX = limitPetX(nearRight ? closest.x - 20 : closest.x + closest.w + 20);
                pet.moveTargetY = limitPetY(closest.y);
                pet.isMoving = true;
                pet.currentSpeed = pet.moveSpeed;
            } else if (pet.eState === 'movingToEnemy') {
                if (pet.isMoving || Math.hypot(pet.x - pet.moveTargetX, pet.y - pet.moveTargetY) >= 5) return;
                pet.eState = 'waitingSlash';
                pet.eSlashStartTime = now;
                pet.isMoving = false;
            } else if (pet.eState === 'waitingSlash') {
                if (now - pet.eSlashStartTime < 500) return;
                if (pet.eTargetEnemy && pet.eTargetEnemy.hp > 0) {
                    dealPetDamage(pet.eTargetEnemy, 20 + (level - 1) * 2, true);
                }
                pet.eState = 'movingBack';
                pet.isMoving = true;
                pet.currentSpeed = pet.eReturnSpeed;
            } else if (pet.eState === 'movingBack') {
                // 动态更新目标点为玩家面前
                pet.moveTargetX = homeX;
                pet.moveTargetY = homeY;
                pet.isMoving = true;
                if (Math.hypot(pet.x - pet.moveTargetX, pet.y - pet.moveTargetY) >= 5) return;
                pet.eState = 'idle';
                pet.eTargetEnemy = null;
                pet.attackCooldown = 180; // 3秒冷却
                pet.isMoving = false;
            }
            // 统一移动逻辑
            if (!pet.isMoving) return;
            const speed = pet.currentSpeed !== undefined ? pet.currentSpeed : pet.moveSpeed;
            const dx = pet.moveTargetX - pet.x;
            const dy = pet.moveTargetY - pet.y;
            const dist = Math.hypot(dx, dy);
            if (dist < speed) {
                pet.x = pet.moveTargetX;
                pet.y = pet.moveTargetY;
                pet.isMoving = false;
            } else {
                pet.x += (dx / dist) * speed;
                pet.y += (dy / dist) * speed;
            }
            pet.x = limitPetX(pet.x);
            pet.y = limitPetY(pet.y);
        },
        draw: (pet) => {
            drawPetSpriteOrPlaceholder(pet, pet.x - cameraX, pet.y, '#ffaa66', '小e', 4);
            if (pet.eState !== 'waitingSlash' || !pet.eTargetEnemy) return;
            const slashImg = getCachedImage('../公用文件/图片/宠物/其他/斩.png');
            const ex = pet.eTargetEnemy.x - cameraX;
            const ey = pet.eTargetEnemy.y;
            if (slashImg.complete && slashImg.naturalWidth > 0) {
                ctx.drawImage(slashImg, ex, ey, pet.eTargetEnemy.w, pet.eTargetEnemy.h);
                return;
            }
            ctx.fillStyle = 'rgba(255,0,0,0.5)';
            ctx.fillRect(ex, ey, pet.eTargetEnemy.w, pet.eTargetEnemy.h);
        }
    }
};

// ---------- 宠物升级系统 ----------
function getPetLevel(petId) {
    return (window.petLevelMap && window.petLevelMap[petId]) || 1;
}
function getPetUpgradeCost(petId) {
    return Math.min(getPetLevel(petId), window.MAX_PET_LEVEL);
}

// 背包与快捷栏统一遍历：只取当前作用域中已存在的容器
function eachItemContainer(fn) {
    if (typeof inventorySlots !== 'undefined') fn(inventorySlots);
    if (typeof hotbarSlots !== 'undefined') fn(hotbarSlots);
}

function countItemTotal(type) {
    let total = 0;
    eachItemContainer((slots) => {
        for (const s of slots) {
            if (s && s.type === type) total += s.count;
        }
    });
    return total;
}

function consumeItemTotal(type, amount) {
    let need = amount;
    eachItemContainer((slots) => {
        for (let i = 0; i < slots.length && need > 0; i++) {
            const s = slots[i];
            if (!s || s.type !== type) continue;
            const take = Math.min(s.count, need);
            s.count -= take;
            need -= take;
            if (s.count <= 0) slots[i] = null;
        }
    });
    return need <= 0;
}

function syncPetLevels() {
    for (const pet of activePets) {
        const lv = getPetLevel(pet.type);
        pet.level = lv;
        pet.levelBonus = lv - 1;
        pet.blackholeDurationBonus = Math.min(2000, Math.floor((lv - 1) / 5) * 500);
        pet.bounceBonus = Math.min(0.04, Math.floor((lv - 1) / 5) * 0.01);
    }
}

function upgradePet(petId) {
    const def = PET_DEFS[petId];
    if (!def) return false;
    if (!window.PET_UPGRADE_MAP || !window.PET_UPGRADE_MAP[petId]) {
        window.showInventoryMessage(`${def.name} 暂无升级材料`);
        return false;
    }
    const lv = getPetLevel(petId);
    if (lv >= window.MAX_PET_LEVEL) {
        window.showInventoryMessage(`${def.name} 已满级`);
        return false;
    }
    const matType = window.PET_UPGRADE_MAP[petId];
    const need = lv;
    if (countItemTotal(matType) < need) {
        const matName = (window.ITEMS && window.ITEMS[matType]) ? window.ITEMS[matType].name : matType;
        window.showInventoryMessage(`材料不足：升级需要 ${need} 个${matName}`);
        return false;
    }
    consumeItemTotal(matType, need);
    window.petLevelMap[petId] = lv + 1;
    syncPetLevels();
    window.showInventoryMessage(`${def.name} 升级到 Lv.${lv + 1}！`);
    if (typeof refreshPetPanel === 'function') refreshPetPanel();
    return true;
}
window.getPetLevel = getPetLevel;
window.getPetUpgradeCost = getPetUpgradeCost;
window.upgradePet = upgradePet;
window.syncPetLevels = syncPetLevels;

// ---------- 通用宠物管理函数 ----------
// 各宠物的初始站位（相对玩家）
const PET_SPAWN_OFFSET = {
    monkey: [-40, -20],
    point618: [0, -60],
    horror: [-50, -40],
    xiaoe: [50, 0, true]
};

function addPet(petType) {
    const def = PET_DEFS[petType];
    if (!def) return false;
    if (!window.ownedPets.includes(petType)) window.ownedPets.push(petType);
    if (activePets.some((p) => p.type === petType)) {
        showInventoryMessage(`已有 ${def.name} 在场`);
        return false;
    }
    const pet = new Pet(petType, def);
    const off = PET_SPAWN_OFFSET[petType] || [0, -40];
    const dirX = off[2] ? (player.facing === 1 ? 50 : -50) : off[0];
    pet.x = player.x + player.w / 2 - 16 + dirX;
    pet.y = off[2] ? player.y + player.h / 2 - 16 : player.y + off[1];
    activePets.push(pet);
    showInventoryMessage(`召唤 ${pet.name}`);
    return true;
}

function removePet(petType) {
    const idx = activePets.findIndex((p) => p.type === petType);
    if (idx === -1) return false;
    const pet = activePets[idx];
    if (pet.resetSkillFunc) pet.resetSkillFunc(pet);
    activePets.splice(idx, 1);
    showInventoryMessage(`收回 ${PET_DEFS[petType].name}`);
    return true;
}

function updateAllPets(now) {
    for (const pet of activePets) {
        const def = PET_DEFS[pet.type];
        if (def.update) def.update(pet, now);
        if (pet.type === 'monkey') {
            if (pet.skillActive && pet.updateSkillMonkey) pet.updateSkillMonkey(pet, now);
            if (pet.updateBlackholes) pet.updateBlackholes(pet, now);
        } else if (def.updateSkill) {
            def.updateSkill(pet, now);
        }
        // 朝向：小e攻击/追击时面向目标，其余跟随玩家朝向
        let facing = 1;
        if (pet.type === 'xiaoe' && pet.eTargetEnemy && pet.eState !== 'idle') {
            facing = (pet.eTargetEnemy.x + pet.eTargetEnemy.w / 2) >= (pet.x + 16) ? 1 : -1;
        } else if (typeof player !== 'undefined' && player && player.facing === -1) {
            facing = -1;
        }
        pet.facing = facing;
    }
}

function drawAllPets() {
    for (const pet of activePets) {
        const def = PET_DEFS[pet.type];
        if (def.draw) def.draw(pet);
    }
}

function onPetKill(petType, enemyX, enemyY, enemyMaxHp) {
    if (petType !== 'monkey') return;
    const pet = activePets.find((p) => p.type === 'monkey');
    if (pet && pet.onKill) pet.onKill(pet, enemyX, enemyY, enemyMaxHp);
}

window.addPet = addPet;
window.removePet = removePet;
window.updateAllPets = updateAllPets;
window.drawAllPets = drawAllPets;
window.updatePet = updateAllPets;
window.drawPet = drawAllPets;
window.onPetKill = onPetKill;
if (!window.ownedPets) window.ownedPets = [];
