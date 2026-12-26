// ========== 场景渲染（不含 UI） ==========
const statusImages = { slow: null, frozen: null, fire: null, permSlow: null, blackhole: null, lightning: null };
const weaponIconCache = {};

// 优化清单第 13 条：武器图标改为进入场景时预加载，避免首次渲染在每帧路径里 new Image() 造成卡顿与闪烁。
function preloadWeaponIcons() {
    if (typeof WEAPONS === 'undefined' || !WEAPONS) return;
    for (const id in WEAPONS) {
        const icon = WEAPONS[id] && WEAPONS[id].icon;
        if (!icon || weaponIconCache[icon]) continue;
        const img = new Image();
        img.src = icon;
        weaponIconCache[icon] = img;
    }
}
window.preloadWeaponIcons = preloadWeaponIcons;
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', preloadWeaponIcons);
} else {
    preloadWeaponIcons();
}

function loadStatusIcons() {
    const icons = {
        slow: '../公用文件/图片/元素和状态/减速.png',
        frozen: '../公用文件/图片/元素和状态/冰冻.png',
        fire: '../公用文件/图片/元素和状态/火焰.png',
        permSlow: '../公用文件/图片/元素和状态/减速-无限.png',
        blackhole: '../公用文件/图片/元素和状态/黑洞.png',
        lightning: '../公用文件/图片/元素和状态/电离子.png'
    };
    for (const [key, src] of Object.entries(icons)) {
        const img = getCachedImage(src);
        statusImages[key] = img;
    }
}
loadStatusIcons();

function drawStatusBadge(img, x, y, size, bg, glyph, opts) {
    if (img && img.complete && img.naturalWidth > 0) {
        ctx.drawImage(img, x, y, size, size);
        return;
    }
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 14px monospace';
    if (opts && opts.centered) {
        const prevAlign = ctx.textAlign;
        ctx.textAlign = 'center';
        ctx.fillText(glyph, x + size / 2, y + size / 2 + 4);
        ctx.textAlign = prevAlign;
    } else {
        ctx.fillText(glyph, x + size / 2 - 5, y + size / 2 + 4);
    }
}

// 状态图标表：test 判定是否绘制，level 取叠加层数（>0 才画 xN），img 为空则用纯色块 + 字形兜底
const STATUS_TABLE = [
    { key: 'frozen',    img: 'frozen',    bg: '#88ccff', glyph: '❄',   test: e => e.frozenUntil && e.frozenUntil > performance.now() },
    { key: 'fire',      img: 'fire',      bg: '#ff6600', glyph: '🔥',  color: '#ffaa00', test: e => e.fireLevel > 0,       level: e => e.fireLevel },
    { key: 'permSlow',  img: 'permSlow',  bg: '#b3b3b3', glyph: '∞',   test: e => !!e.hasPermanentSlow },
    { key: 'blackhole', img: 'blackhole', bg: '#4400aa', glyph: '🕳️', color: '#ffffff', test: e => e.blackholeLevel > 0,  level: e => e.blackholeLevel },
    { key: 'slow',      img: 'slow',      bg: '#cccc99', glyph: '🐢',  color: '#ffff00', test: e => e.slowLevel > 0,       level: e => e.slowLevel },
    { key: 'weak',      img: null,        bg: '#8866aa', glyph: '💀',  color: '#cc99ff', test: e => e.weakLevel > 0,       level: e => e.weakLevel, centered: true }
];

function drawStatusStack(e, sx, iconSize, startOffsetY) {
    let offsetY = startOffsetY || 0;
    const baseY = e.y - iconSize - 2;
    for (const st of STATUS_TABLE) {
        if (!st.test(e)) continue;
        const iconX = sx + e.w / 2 - iconSize / 2;
        const iconY = baseY - offsetY;
        drawStatusBadge(st.img ? statusImages[st.img] : null, iconX, iconY, iconSize, st.bg, st.glyph, { centered: st.centered });
        const lv = st.level ? st.level(e) : 0;
        if (lv > 0) {
            ctx.fillStyle = st.color;
            ctx.font = 'bold 12px monospace';
            ctx.fillText('x' + lv, iconX + iconSize - 8, iconY + iconSize - 4);
        }
        offsetY += 26;
    }
    return offsetY;
}

function updateCam() {
    let target = cameraX;
    let psx = player.x - cameraX;
    if (psx < DEAD_ZONE_LEFT) target = player.x - DEAD_ZONE_LEFT;
    else if (psx > DEAD_ZONE_RIGHT) target = player.x - DEAD_ZONE_RIGHT;
    target = Math.min(Math.max(0, target), WORLD_W - VIEW_W);
    cameraX += (target - cameraX) * 0.1;
    cameraX = Math.min(Math.max(0, cameraX), WORLD_W - VIEW_W);
}

// ========== 优化 4.4：地形 / 背景层离屏缓存 ==========
// 底色、牢房格、黑屋装饰的像素结果恒定，原先每帧用数十次 fillRect 重画。
// 改为按 CHUNK_SIZE 切块烘焙成贴图，每帧只对可见块 drawImage。
// 跨块元素用「与块相交」判定，超出块范围的部分由离屏 canvas 边界自然裁掉，
// 绘制结果与逐帧矢量绘制一致。
const TERRAIN_BLOCK_W = CHUNK_SIZE;

// 场景签名：参与缓存的静态数据一旦变化（换地图 / 装饰增减），缓存键随之改变
function terrainCacheSignature() {
    const cellCount = (typeof prisonCells !== 'undefined' && prisonCells) ? prisonCells.length : 0;
    const decoCount = (typeof DECOS !== 'undefined' && DECOS) ? DECOS.length : 0;
    return MAP_CHUNKS + '_' + cellCount + '_' + decoCount;
}

// 在离屏上下文 g 上绘制「以 bx 起始、宽 bw」的静态背景块（坐标已换算为块内局部坐标）
function drawTerrainBlock(g, bx, bw) {
    g.clearRect(0, 0, bw, WORLD_H);
    g.fillStyle = '#0a0a0f';
    g.fillRect(0, 0, bw, WORLD_H);

    // 牢房背景（监狱专用）
    if (typeof prisonCells !== 'undefined' && prisonCells.length > 0) {
        prisonCells.forEach(c => {
            if (c.x + c.width <= bx || c.x >= bx + bw) return;
            const sx = c.x - bx;
            g.fillStyle = 'rgba(40,45,55,0.25)';
            g.fillRect(sx, c.y, c.width, c.height);
            g.fillStyle = 'rgba(180,190,200,0.15)';
            // 栏杆数量与位置必须按「完整牢房宽度」计算（c.width），
            // 不能按块裁剪后的段宽计算，否则栏杆数会随相机位置与块边界跳动。
            const barCount = Math.floor(c.width / 22);
            for (let i = 0; i < barCount; i++) {
                const barX = c.x + i * 22 + 4;
                if (barX + 3 <= bx || barX >= bx + bw) continue;
                g.fillRect(barX - bx, c.y, 3, c.height);
            }
            g.fillStyle = 'rgba(180,190,200,0.2)';
            g.fillRect(sx, c.y, c.width, 3);
            g.fillRect(sx, c.y + c.height - 3, c.width, 3);
            g.strokeStyle = 'rgba(180,190,200,0.12)';
            g.lineWidth = 1.5;
            g.strokeRect(sx, c.y, c.width, c.height);
        });
    }

    // 黑屋装饰
    if (typeof DECOS !== 'undefined' && DECOS.length > 0) {
        DECOS.forEach(d => {
            if (d.x + d.w <= bx || d.x >= bx + bw) return;
            g.fillStyle = d.color;
            g.fillRect(d.x - bx, d.y, d.w, d.h);
        });
    }
}

// 回退路径：WSStatic 不可用时仍按原实现逐帧绘制，保证功能不受缓存模块影响
function drawTerrainLegacy() {
    ctx.fillStyle = '#0a0a0f';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    // 牢房背景（监狱专用）
    if (typeof prisonCells !== 'undefined' && prisonCells.length > 0) {
        prisonCells.forEach(c => {
            let sx = c.x - cameraX;
            if (sx + c.width < 0 || sx > VIEW_W) return;
            ctx.fillStyle = 'rgba(40,45,55,0.25)';
            ctx.fillRect(sx, c.y, c.width, c.height);
            ctx.fillStyle = 'rgba(180,190,200,0.15)';
            const barCount = Math.floor(c.width / 22);
            for (let i = 0; i < barCount; i++) {
                ctx.fillRect(sx + i * 22 + 4, c.y, 3, c.height);
            }
            ctx.fillStyle = 'rgba(180,190,200,0.2)';
            ctx.fillRect(sx, c.y, c.width, 3);
            ctx.fillRect(sx, c.y + c.height - 3, c.width, 3);
            ctx.strokeStyle = 'rgba(180,190,200,0.12)';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(sx, c.y, c.width, c.height);
        });
    }

    // 黑屋装饰
    if (typeof DECOS !== 'undefined' && DECOS.length > 0) {
        DECOS.forEach(d => {
            let sx = d.x - cameraX;
            if (sx + d.w < 0 || sx > VIEW_W) return;
            ctx.fillStyle = d.color;
            ctx.fillRect(sx, d.y, d.w, d.h);
        });
    }
}

// 缓存路径：返回 true 表示背景已由贴图完成绘制
// 缓存键：terrain:{场景签名}:{块号}（dpr 由 WSStatic 在内部并入失效判定）
function drawTerrainCached() {
    if (!window.WSStatic || typeof TERRAIN_BLOCK_W !== 'number' || TERRAIN_BLOCK_W <= 0) return false;
    try {
        const bw = TERRAIN_BLOCK_W;
        const sig = terrainCacheSignature();
        const blockCount = Math.max(1, Math.ceil(WORLD_W / bw));
        const first = Math.max(0, Math.floor(cameraX / bw));
        const last = Math.min(blockCount - 1, Math.floor((cameraX + VIEW_W - 0.001) / bw));
        for (let i = first; i <= last; i++) {
            const bx = i * bw;
            const item = window.WSStatic.get('terrain:' + sig + ':' + i, bw, WORLD_H, (g) => drawTerrainBlock(g, bx, bw));
            if (item) {
                window.WSStatic.draw(ctx, item, bx - cameraX, 0);
            } else {
                // 贴图烘焙失败时本块回退为纯底色，避免出现未覆盖的残留像素
                ctx.fillStyle = '#0a0a0f';
                ctx.fillRect(bx - cameraX, 0, bw, WORLD_H);
            }
        }
        return true;
    } catch (e) {
        return false;
    }
}

// ========== 优化 4.4：角色面板静态框体离屏缓存 ==========
// 金边框、标题文字、头像框底与描边在面板打开期间完全恒定，合成一张贴图；
// 头像字母、名称、等级、经验条比例、金币、装备槽、角色切换列表等动态内容仍实时绘制。
function paintCharPanelFrame(g, w, h, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    g.strokeStyle = 'gold';
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(ox, oy, w, h, 16);
    g.stroke();

    g.fillStyle = '#ffd966';
    g.font = 'bold 22px monospace';
    g.textAlign = 'center';
    g.fillText('角色信息', ox + w / 2, oy + 32);
    g.textAlign = 'start';

    // 头像框（相对面板左上角 18, 46）
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.beginPath();
    g.roundRect(ox + 18, oy + 46, 52, 52, 10);
    g.fill();
    g.strokeStyle = '#c8b58c';
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(ox + 18, oy + 46, 52, 52, 10);
    g.stroke();
}

// 缓存键：hud:char-panel-frame（dpr 变化或 resize 后由 WSStatic 自动作废重建）
function hudPanelFrame(w, h) {
    if (!window.WSStatic) return null;
    try {
        return window.WSStatic.get('hud:char-panel-frame', w, h, paintCharPanelFrame);
    } catch (e) {
        return null;
    }
}

function drawScene() {
    if (!drawTerrainCached()) drawTerrainLegacy();

    // 存档点
    savePoints.forEach(sp => {
        let sx = sp.starX - cameraX;
        if (sx + 25 < 0 || sx - 25 > VIEW_W) return;
        let sy = WORLD_H - 70, sz = ANIMATION_SIZE / 2;
        if (saveStarImage && saveStarImage.complete) {
            // 优化 4.3：原实现是「普通绘制一次 + shadowBlur=10 再绘制一次」，
            // 每帧多做一次全量高斯模糊。改为先用预渲染径向光斑铺一层金色辉光，
            // 再单次绘制星星，观感等价且不再逐帧走 shadowBlur。
            if (window.WSGlow) {
                window.WSGlow.blob(ctx, sx, sy, ANIMATION_SIZE * 0.72, 'rgba(255,215,0,0.5)', 0.75);
            }
            ctx.drawImage(saveStarImage, sx - sz, sy - sz, ANIMATION_SIZE, ANIMATION_SIZE);
        } else {
            ctx.fillStyle = '#ffd700';
            ctx.beginPath();
            ctx.arc(sx, sy, 16, 0, 2 * Math.PI);
            ctx.fill();
            ctx.fillStyle = '#ffaa33';
            for (let i = 0; i < 6; i++) {
                let a = i * Math.PI * 2 / 6;
                ctx.beginPath();
                ctx.arc(sx + Math.cos(a) * 24, sy + Math.sin(a) * 24, 6, 0, 2 * Math.PI);
                ctx.fill();
            }
        }
    });

    // 敌人
    enemies.forEach(e => {
        let sx = e.x - cameraX;
        if (sx + e.w < 0 || sx > VIEW_W) return;
        // 受击形变（Squash & Stretch）：命中瞬间挤压后回弹
        let dw = e.w, dh = e.h, dx = sx, dy = e.y;
        if (e.squash > 0) {
            const sq = e.squash;
            const sqx = 1 + sq * 0.55 * Math.sin(e.squashPhase);
            const sqy = 1 - sq * 0.4 * Math.sin(e.squashPhase);
            dw *= sqx; dh *= sqy;
            dx = sx + (e.w - dw) / 2;
            dy = e.y + (e.h - dh);
        }
        // 惯性抖动（Wobble）：受击后短时左右晃动
        if (e.wobble > 0) {
            dx += Math.sin(e.wobblePhase) * e.wobble;
        }
        ctx.fillStyle = e.hitFlash > 0 ? '#ffffff' : e.color;
        ctx.fillRect(dx, dy, dw, dh);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 12px monospace';
        ctx.fillText(e.hp, sx + 6, e.y - 5);

        const iconSize = 24;
        // 优化清单第 10 条：状态图标改为表驱动（新增状态只需在 STATUS_TABLE 追加一行），
        // 统一用 offsetY 堆叠，避免每个状态各写一份坐标计算。
        let offsetY = drawStatusStack(e, sx, iconSize, 0);


        if (e.lightningLevel > 0) {
            const lightningSize = 28;
            let lx = sx + e.w / 2 - lightningSize / 2;
            let ly = e.y - lightningSize - 2 - offsetY;
            const pulse = Math.sin(performance.now() / 200 + e.x) * 0.3 + 0.7;
            if (statusImages.lightning && statusImages.lightning.complete && statusImages.lightning.naturalWidth > 0) {
                // 优化 4.3：图标 + 紫色发光改为预渲染贴图（原每帧 shadowBlur = 15*pulse）
                if (window.WSGlow) {
                    const sLight = window.WSGlow.sprite('enemy-lightning-icon', lightningSize, lightningSize, 16, 15, '#aa66ff',
                        function (g, w, h) { g.drawImage(statusImages.lightning, 0, 0, w, h); });
                    ctx.save();
                    ctx.globalAlpha = pulse;    // 用整体透明度近似原模糊半径的脉动
                    window.WSGlow.draw(ctx, sLight, lx, ly);
                    ctx.restore();
                } else {
                    // 兜底分支同样不用 shadowBlur：改用预渲染光斑 + 图标直接绘制
                    ctx.save();
                    if (window.WSGlow) WSGlow.blob(ctx, lx + lightningSize / 2, ly + lightningSize / 2,
                        lightningSize, 'rgba(170,102,255,0.9)', pulse, true);
                    ctx.drawImage(statusImages.lightning, lx, ly, lightningSize, lightningSize);
                    ctx.restore();
                }
            } else {
                // 优化 4.3：发光方块改为预渲染贴图（原每帧 shadowBlur = 20*pulse）
                if (window.WSGlow) {
                    const sBox = window.WSGlow.sprite('enemy-lightning-box', lightningSize + 8, lightningSize + 8, 16, 20, '#aa66ff',
                        function (g, w, h) { g.fillStyle = '#c9a4ff'; g.fillRect(0, 0, w, h); });
                    ctx.save();
                    ctx.globalAlpha = 0.45 * pulse;
                    window.WSGlow.draw(ctx, sBox, lx - 4, ly - 4);
                    ctx.restore();
                } else {
                    ctx.save();
                    ctx.fillStyle = 'rgba(170,102,255,' + (0.3 * pulse) + ')';
                    ctx.fillRect(lx - 4, ly - 4, lightningSize + 8, lightningSize + 8);
                    ctx.restore();
                }
                ctx.save();
                ctx.fillStyle = '#aa88ff';
                ctx.font = 'bold 16px monospace';
                ctx.textAlign = 'center';
                ctx.fillText('⚡', sx + e.w / 2, ly + lightningSize - 2);
                ctx.restore();
            }
            ctx.fillStyle = '#cc99ff';
            ctx.font = 'bold 10px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('x' + e.lightningLevel, sx + e.w / 2, ly + lightningSize + 12);
            ctx.textAlign = 'start';
        }

        if (e.weaponId && typeof WEAPONS !== 'undefined' && WEAPONS[e.weaponId]) {
            const weapon = WEAPONS[e.weaponId];
            const wSize = 20;
            const wx = sx + e.w - wSize - 2;
            const wy = e.y - wSize - 2;
            let img = weaponIconCache[weapon.icon];
            if (!img) {
                img = new Image();
                img.src = weapon.icon;
                weaponIconCache[weapon.icon] = img;
            }
            if (img.complete && img.naturalWidth > 0) {
                ctx.drawImage(img, wx, wy, wSize, wSize);
            } else {
                ctx.fillStyle = '#333';
                ctx.fillRect(wx, wy, wSize, wSize);
                ctx.fillStyle = '#fff';
                ctx.font = '12px monospace';
                ctx.textAlign = 'center';
                ctx.fillText(weapon.name[0], wx + wSize / 2, wy + wSize / 2 + 4);
                ctx.textAlign = 'start';
            }
        }

        if (e.controlledByPet) {
            ctx.save();
            ctx.globalAlpha = 0.4;
            ctx.strokeStyle = '#aa88ff';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(sx + e.w / 2, e.y + e.h / 2, e.w / 2 + 5, 0, 2 * Math.PI);
            ctx.stroke();
            ctx.restore();
        }
    });

    // 合成标记：当前合成组红色连线 + 头顶预警红点
    if (typeof smallMergeGroup !== 'undefined' && smallMergeGroup.length === 3) {
        let pts = smallMergeGroup.map(e => ({ x: e.x + e.w / 2 - cameraX, y: e.y - 6 }));
        ctx.strokeStyle = '#ff0000';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
            ctx.moveTo(pts[i].x, pts[i].y);
            ctx.lineTo(pts[(i + 1) % pts.length].x, pts[(i + 1) % pts.length].y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        for (let e of smallMergeGroup) {
            let sx2 = e.x - cameraX;
            let pulse = Math.sin(performance.now() / 100) * 0.5 + 0.5;
            ctx.fillStyle = 'rgba(255,0,0,' + (0.4 + 0.6 * pulse).toFixed(2) + ')';
            ctx.beginPath();
            ctx.arc(sx2 + e.w / 2, e.y - 8, 5, 0, 2 * Math.PI);
            ctx.fill();
        }
    }

    // 投射物
    projectiles.forEach(b => {
        let sx = b.x - cameraX;
        if (sx + b.w < 0 || sx > VIEW_W) return;
        if (b.isEnemy) {
            ctx.fillStyle = '#fff';
            ctx.fillRect(sx, b.y, b.w, b.h);
        } else if (b.isTechSpear) {
            const cx = sx + b.w / 2;
            const cy = b.y + b.h / 2;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(b.facing, 1);
            ctx.rotate(-Math.PI / 2);
            let spearImg = getCachedImage('../公用文件/图片/装备/武器/科技长矛.png');
            if (spearImg.complete && spearImg.naturalWidth > 0) {
                ctx.drawImage(spearImg, -b.w / 2, -b.h / 2, b.w, b.h);
            } else {
                // 兜底分支同样不用 shadowBlur：用预渲染青色光斑承担发光，形状本身硬边填充
                if (window.WSGlow) WSGlow.blob(ctx, 0, 0, 34, 'rgba(0, 204, 255, 0.85)', 0.85, true);
                ctx.fillStyle = '#00ccff';
                const len = 30;
                ctx.fillRect(-3, -len / 2, 6, len);
                ctx.beginPath();
                ctx.moveTo(0, -len / 2 - 12);
                ctx.lineTo(-9, -len / 2 + 2);
                ctx.lineTo(9, -len / 2 + 2);
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        } else if (b.isBlackhole) {
            const cx = sx + b.w / 2, cy = b.y + b.h / 2;
            const radius = b.w / 2;
            b.angle = (b.angle || 0) + 0.08;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(b.angle);
            const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
            gradient.addColorStop(0, '#000000');
            gradient.addColorStop(0.5, '#4400aa');
            gradient.addColorStop(1, '#ff6600');
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,100,50,0.6)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(0, 0, radius * 0.8, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        } else if (b.isArrow) {
            if (b.img && b.img.complete && b.img.naturalWidth > 0) {
                ctx.drawImage(b.img, sx, b.y, b.w, b.h);
            } else {
                ctx.fillStyle = '#ffaa44';
                ctx.fillRect(sx, b.y, b.w, b.h);
                ctx.strokeStyle = '#ffffff';
                ctx.strokeRect(sx, b.y, b.w, b.h);
            }
        } else if (b.isFireball) {
            // 优化 4.3：原实现「画圆 → 设 shadowBlur=10 再填一次」，
            // 改为预渲染橙色光斑打底 + 单次填圆，火焰层次更稳且无模糊开销。
            const fx = sx + b.w / 2, fy = b.y + b.h / 2, fr = b.w / 2;
            if (window.WSGlow) {
                window.WSGlow.blob(ctx, fx, fy, fr + 12, 'rgba(255,165,0,0.6)', 0.9);
            }
            ctx.fillStyle = b.color || '#ff6600';
            ctx.beginPath();
            ctx.arc(fx, fy, fr, 0, 2 * Math.PI);
            ctx.fill();
        } else {
            ctx.save();
            ctx.translate(sx + b.w / 2, b.y + b.h / 2);
            ctx.rotate(b.angle);
            ctx.fillStyle = '#b8860b';
            ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
            ctx.restore();
        }
    });

    // 黑洞权杖：黑洞区域渲染
    if (window.blackholeZones && window.blackholeZones.length > 0) {
        for (let z of window.blackholeZones) {
            let sx = z.x - cameraX;
            if (sx + z.r < 0 || sx - z.r > VIEW_W) continue;
            let alpha = Math.max(0.25, Math.min(1, z.ttl / 3000));
            ctx.save();
            const gradient = ctx.createRadialGradient(sx, z.y, 0, sx, z.y, z.r);
            gradient.addColorStop(0, 'rgba(30,0,60,' + (0.55 * alpha) + ')');
            gradient.addColorStop(0.7, 'rgba(80,0,160,' + (0.35 * alpha) + ')');
            gradient.addColorStop(1, 'rgba(255,120,40,' + (0.25 * alpha) + ')');
            ctx.fillStyle = gradient;
            ctx.beginPath();
            ctx.arc(sx, z.y, z.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(255,100,50,' + (0.5 * alpha) + ')';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sx, z.y, z.r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
        }
    }

    if (boss) {
        lasers.forEach(l => {
            let sy = 0, ey = WORLD_H, sx, ex;
            if (l.angle === 0) { sx = l.x; ex = l.x; }
            else { let e = getSlantLaserEndpoints(l.x, l.angle); sx = e.startX; ex = e.endX; }
            let ssx = sx - cameraX, sex = ex - cameraX;
            ctx.beginPath();
            ctx.moveTo(ssx, sy);
            if (l.state === 'warn') {
                ctx.lineTo(sex, ey);
                ctx.strokeStyle = 'rgba(255,0,0,' + (0.3 + Math.sin(l.blink * 2 * Math.PI) * 0.2) + ')';
                ctx.lineWidth = 20;
                ctx.stroke();
            } else if (l.state === 'act') {
                let cy = sy + (ey - sy) * l.factor, cx = sx + (ex - sx) * l.factor;
                ctx.lineTo(cx - cameraX, cy);
                ctx.strokeStyle = 'rgba(255,50,50,0.9)';
                ctx.lineWidth = 22;
                ctx.stroke();
            }
        });
    }

    // BOSS
    if (boss) {
        let sx = boss.x - cameraX;
        if (sx + boss.w > 0 && sx < VIEW_W) {
            // 受击形变/抖动
            let dw = boss.w, dh = boss.h, dx0 = sx, dy0 = boss.y;
            if (boss.squash > 0) {
                const sq = boss.squash;
                const sqx = 1 + sq * 0.55 * Math.sin(boss.squashPhase);
                const sqy = 1 - sq * 0.4 * Math.sin(boss.squashPhase);
                dw *= sqx; dh *= sqy;
                dx0 = sx + (boss.w - dw) / 2;
                dy0 = boss.y + (boss.h - dh);
            }
            if (boss.wobble > 0) dx0 += Math.sin(boss.wobblePhase) * boss.wobble;
            let cw = dw / 4, ch = dh / 4;
            for (let i = 0; i < 4; i++) {
                for (let j = 0; j < 4; j++) {
                    ctx.fillStyle = boss.colors[i * 4 + j];
                    ctx.fillRect(dx0 + j * cw, dy0 + i * ch, cw, ch);
                }
            }
            ctx.fillStyle = '#f00';
            ctx.fillRect(dx0, boss.y - 12, dw, 6);
            ctx.fillStyle = '#0f0';
            ctx.fillRect(dx0, boss.y - 12, dw * (boss.hp / boss.maxHp), 6);
        }
    }

    // 近战命中粒子（世界坐标 -> 屏幕坐标，必须减去相机偏移才能贴住被击中的敌人）
    if (typeof HIT_PARTICLES !== 'undefined' && HIT_PARTICLES.length) {
        for (let i = 0; i < HIT_PARTICLES.length; i++) {
            const p = HIT_PARTICLES[i];
            const alpha = Math.max(0, p.life);
            if (alpha <= 0) continue;
            const psx = p.x - cameraX;
            const psy = p.y - (typeof cameraY !== 'undefined' ? cameraY : 0);
            if (psx < -20 || psx > VIEW_W + 20) continue;
            ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(psx, psy, Math.max(0.6, p.size * alpha), 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // 玩家
    let px = player.x - cameraX + player.visualOffX;
    // 冰霜之翼滑翔拖尾（推进+绘制）
    if (window.iceTrail) {
        for (let i = window.iceTrail.length - 1; i >= 0; i--) {
            const p = window.iceTrail[i];
            p.life -= 0.045;
            p.y += (p.vy || 0.4);
            if (p.life <= 0) window.iceTrail.splice(i, 1);
        }
        for (const p of window.iceTrail) {
            ctx.save();
            ctx.globalAlpha = Math.max(0, p.life) * 0.6;
            ctx.fillStyle = '#aaf4ff';
            ctx.beginPath();
            ctx.arc(p.x - cameraX, p.y - cameraY, 1.5 + p.life * 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }
    }
    // 科技护盾（激活时角色前方半透明能量六边形）
    if (window.shieldActive) {
        const scx = px + player.w / 2, scy = player.y + player.h / 2;
        const shieldPulse = 0.75 + 0.25 * Math.sin(performance.now() / 90);
        const hexPath = function (scale) {
            ctx.beginPath();
            for (let k = 0; k < 6; k++) {
                const a = Math.PI / 6 + k * Math.PI / 3;
                const rx = scx + 26 * scale * Math.cos(a), ry = scy + 26 * scale * Math.sin(a);
                if (k === 0) ctx.moveTo(rx, ry); else ctx.lineTo(rx, ry);
            }
            ctx.closePath();
        };
        ctx.save();
        // 优化 4.3：原 shadowBlur = 14 的青色外发光改为「两层 lighter 描边光晕」，
        // 用同心外扩 + 低透明 + 加粗描边模拟高斯扩散，不再进入阴影模糊路径。
        ctx.globalCompositeOperation = 'lighter';
        const halo = [[1.34, 0.10, 6], [1.17, 0.18, 4]];
        for (let h = 0; h < halo.length; h++) {
            ctx.globalAlpha = shieldPulse * halo[h][1];
            ctx.strokeStyle = '#33eeff';
            ctx.lineWidth = halo[h][2];
            hexPath(halo[h][0]);
            ctx.stroke();
        }
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = shieldPulse;
        ctx.strokeStyle = '#33eeff';
        ctx.lineWidth = 2.5;
        hexPath(1);
        ctx.stroke();
        ctx.globalAlpha *= 0.2;
        ctx.fillStyle = '#33eeff';
        hexPath(1);
        ctx.fill();
        ctx.restore();
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(px, player.y, player.w, player.h);
    ctx.fillStyle = '#333';
    ctx.beginPath();
    ctx.roundRect(px + player.w / 2 - 14, player.y - 20, 28, 20, 6);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(player.facing === 1 ? '→' : '←', px + player.w / 2, player.y - 10);
    ctx.fillStyle = '#ff0';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('⤴' + player.jumpsLeft, px + player.w / 2, player.y - 23);

    // 宠物
    if (typeof drawAllPets === 'function') drawAllPets();

    // 角色面板
    if (characterPanelOpen) {
        const W = VIEW_W, H = VIEW_H;
        const panelW = 400, panelH = 320;
        const px2 = (W - panelW) / 2, py2 = (H - panelH) / 2;
        // 优化 4.3：面板底图（含 20px 外投影）预渲染一次后复用，
        // 替代原「每帧设 shadowBlur = 20 再 fill 圆角矩形」的做法。
        if (window.WSGlow) {
            const panelBg = window.WSGlow.sprite('char-panel-bg', panelW, panelH, 26, 20, 'rgba(0,0,0,0.5)',
                function (g, w, h) {
                    g.fillStyle = 'rgba(20,20,30,0.92)';
                    g.beginPath();
                    g.roundRect(0, 0, w, h, 16);
                    g.fill();
                });
            window.WSGlow.draw(ctx, panelBg, px2, py2);
        } else {
            ctx.fillStyle = 'rgba(20,20,30,0.92)';
            ctx.beginPath();
            ctx.roundRect(px2, py2, panelW, panelH, 16);
            ctx.fill();
        }
        // 优化 4.4：金边框 + 标题 + 头像框底/描边合成一张贴图，每帧仅一次 drawImage
        const panelFrame = hudPanelFrame(panelW, panelH);
        if (panelFrame) {
            window.WSStatic.draw(ctx, panelFrame, px2, py2);
        } else {
            paintCharPanelFrame(ctx, panelW, panelH, px2, py2);
        }
        // 当前角色详情（原神风格：头像/名称/等级/经验条/金币/经验物品/装备）
        const ch = CHARACTERS[window.currentCharacter] || CHARACTERS.ava;
        const detX = px2 + 18, detY = py2 + 46;
        ctx.fillStyle = (window.currentCharacter === 'ava') ? '#7ec8ff' : '#ff9d5c';
        ctx.font = 'bold 26px monospace';
        ctx.textAlign = 'center';
        ctx.fillText((window.currentCharacter === 'ava') ? 'A' : 'B', detX + 26, detY + 36);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 16px monospace';
        ctx.fillText(ch.name || (window.currentCharacter === 'ava' ? 'Ava' : 'Bl'), detX + 64, detY + 18);
        ctx.fillStyle = '#ffd966';
        ctx.font = 'bold 13px monospace';
        ctx.fillText('Lv.' + ch.level, detX + 64, detY + 38);
        // 经验条（金色渐变）
        const need = expToNext(ch.level);
        const ratio = Math.min(1, ch.exp / need);
        const barX = detX + 64, barY = detY + 46, barW = panelW - 160, barH = 10;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, 5);
        ctx.fill();
        if (ratio > 0) {
            const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
            grad.addColorStop(0, '#8a6a2f');
            grad.addColorStop(0.5, '#f5c84c');
            grad.addColorStop(1, '#ffe9a0');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.roundRect(barX, barY, barW * ratio, barH, 5);
            ctx.fill();
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.3)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, 5);
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(Math.floor(ch.exp) + ' / ' + need + (ch.level >= 50 ? ' MAX' : ''), barX + barW, barY - 3);
        ctx.textAlign = 'left';
        // 金币 + 经验物品持有量（独立资源不占背包格）
        ctx.fillStyle = '#ffd966';
        ctx.font = 'bold 12px monospace';
        ctx.fillText('金币 ' + gold, detX, detY + 72);
        ctx.fillStyle = '#a5d6a5';
        ctx.fillText('基础经验 ' + basicExp, detX + 110, detY + 72);
        ctx.fillStyle = '#c9a6ff';
        ctx.fillText('中等经验 ' + midExp, detX + 225, detY + 72);
        // 经验使用按钮（鼠标可直接点击；键盘 Q/R 仍可用）
        const expBtnW = 150, expBtnH = 30, expBtnY = detY + 80;
        const expBtnBasicX = detX, expBtnMidX = detX + expBtnW + 10;
        const drawExpBtn = function (bx, label, count, accent) {
            const usable = count > 0;
            ctx.fillStyle = usable ? accent : 'rgba(255,255,255,0.06)';
            ctx.beginPath();
            ctx.roundRect(bx, expBtnY, expBtnW, expBtnH, 8);
            ctx.fill();
            ctx.strokeStyle = usable ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.15)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect(bx, expBtnY, expBtnW, expBtnH, 8);
            ctx.stroke();
            ctx.fillStyle = usable ? '#1b1b24' : 'rgba(255,255,255,0.35)';
            ctx.font = 'bold 13px monospace';
            ctx.textAlign = 'center';
            ctx.fillText(label + ' x' + count, bx + expBtnW / 2, expBtnY + 20);
            ctx.textAlign = 'left';
        };
        drawExpBtn(expBtnBasicX, '用基础经验(Q)', basicExp, 'rgba(165,214,165,0.92)');
        drawExpBtn(expBtnMidX, '用中等经验(R)', midExp, 'rgba(201,166,255,0.92)');
        // 按钮命中区交给 game-loop.js 的 mousedown 做点击判定（坐标与画布逻辑坐标一致）
        window.WS_CHAR_PANEL_BTN = {
            basic: { x: expBtnBasicX, y: expBtnY, w: expBtnW, h: expBtnH },
            mid: { x: expBtnMidX, y: expBtnY, w: expBtnW, h: expBtnH }
        };
        // 武器 / 装备槽（挂饰2 / 面具1 / 外衣1）
        const wname = (id) => (window.WEAPONS && WEAPONS[id]) ? WEAPONS[id].name : (ITEMS[id] ? ITEMS[id].name : (id || '无'));
        const ename = (i) => (ch.savedEquipSlots && ch.savedEquipSlots[i] && ch.savedEquipSlots[i].type) ? (ITEMS[ch.savedEquipSlots[i].type] ? ITEMS[ch.savedEquipSlots[i].type].name : ch.savedEquipSlots[i].type) : '空';
        ctx.fillStyle = '#ddd';
        ctx.font = '12px monospace';
        ctx.fillText('武器: ' + wname(ch.savedWeapon), detX, detY + 128);
        ctx.fillText('挂饰: ' + ename(0) + ' / ' + ename(1), detX, detY + 148);
        ctx.fillText('面具: ' + ename(2) + ' / 外衣: ' + ename(3), detX, detY + 168);
        // 角色切换列表
        const items = ['Ava', 'Bl'];
        for (let i = 0; i < items.length; i++) {
            const y = py2 + 236 + i * 34;
            const isSelected = (i === characterSelectOption);
            const isActive = (window.currentCharacter === (i === 0 ? 'ava' : 'bl'));
            ctx.fillStyle = isSelected ? '#ffaa00' : (isActive ? '#44ff44' : '#666');
            ctx.fillRect(px2 + 20, y - 14, panelW - 40, 30);
            ctx.strokeStyle = isSelected ? 'gold' : '#888';
            ctx.lineWidth = isSelected ? 2 : 1;
            ctx.strokeRect(px2 + 20, y - 14, panelW - 40, 30);
            ctx.fillStyle = '#fff';
            ctx.font = '18px monospace';
            ctx.textAlign = 'left';
            ctx.fillText((i === 0 ? '🟦 ' : '🟦 ') + items[i], px2 + 35, y + 6);
            if (isActive && !isSelected) {
                ctx.fillStyle = '#44ff44';
                ctx.font = '12px monospace';
                ctx.textAlign = 'right';
                ctx.fillText('(当前)', px2 + panelW - 25, y + 6);
            }
            if (i === 1 && !window.characterUnlocked) {
                ctx.fillStyle = '#ff4444';
                ctx.font = '12px monospace';
                ctx.textAlign = 'right';
                ctx.fillText('(未解锁)', px2 + panelW - 25, y + 6);
            }
        }
        ctx.fillStyle = '#aaa';
        ctx.font = '12px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('按 1/2 切换  按 P 关闭', W / 2, py2 + panelH - 15);
        ctx.textAlign = 'start';
    }

    // 复合弓瞄准
    if (compoundBowCharging && currentWeapon && currentWeapon.isCompound) {
        let sx = compoundBowPreviewX - cameraX;
        let sy = compoundBowPreviewY;
        if (sx > -20 && sx < VIEW_W + 20 && sy > -20 && sy < VIEW_H + 20) {
            ctx.save();
            if (compoundBowHitEnemy) {
                ctx.strokeStyle = '#ff4444';
                ctx.fillStyle = 'rgba(255,68,68,0.5)';
            } else {
                ctx.strokeStyle = '#ffaa44';
                ctx.fillStyle = 'rgba(255,170,68,0.3)';
            }
            ctx.setLineDash([]);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(sx, sy, 8, 0, 2 * Math.PI);
            ctx.stroke();
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(sx - 12, sy);
            ctx.lineTo(sx + 12, sy);
            ctx.moveTo(sx, sy - 12);
            ctx.lineTo(sx, sy + 12);
            ctx.stroke();
            ctx.restore();
        }
    }
}