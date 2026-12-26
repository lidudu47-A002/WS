// ========== 优化 4.4：HUD 静态底图离屏缓存 ==========
// 只烘焙「位置 / 尺寸 / 颜色恒定」的部件：底板、内槽、分隔线、图标底框、静态标签。
// 血条填充比例、HP 数值、充能百分比、装备图标本身等动态内容仍每帧实时绘制。
// 缓存键：hud:hp-base / hud:shield-base / hud:iconframe:{mask|cross|weapon} / hud:msgbox
// 失效条件：WSStatic 内部按 dpr 变化或 resize 整池清空后自动重建。
const HUD_HP_BASE = { x: 10, y: 10, w: 180, h: 24 };
const HUD_SHIELD_BASE = { x: 10, y: 34, w: 180, h: 18 };

// 画笔统一按「左上角 offset + 逻辑宽高」作画：
// 烘焙贴图时 offset 为 0，回退直绘时 offset 为屏幕绝对坐标，两种路径像素结果一致。
function paintHpHudBase(g, w, h, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.beginPath();
    g.roundRect(ox, oy, w, h, 8);
    g.fill();

    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.font = '10px "Segoe UI", monospace';
    g.textAlign = 'left';
    g.fillText('HP', ox + 6, oy + 10);
    g.textAlign = 'start';

    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.beginPath();
    g.roundRect(ox + 30, oy + 3, w - 44, h - 10, 6);
    g.fill();
}

function paintShieldHudBase(g, w, h, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.beginPath();
    g.roundRect(ox, oy, w, h, 6);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.beginPath();
    g.roundRect(ox + 26, oy + 3, w - 34, 10, 5);
    g.fill();
}

function paintIconFrame(g, w, h, color, border, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(ox, oy, w, h, 8);
    g.fill();
    if (border) {
        g.strokeStyle = border;
        g.lineWidth = 1;
        g.beginPath();
        g.roundRect(ox, oy, w, h, 8);
        g.stroke();
    }
}

function paintMsgBox(g, w, h, ox, oy) {
    ox = ox || 0; oy = oy || 0;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.beginPath();
    g.roundRect(ox, oy, w, h, 16);
    g.fill();
}

// 取贴图并合成；WSStatic 不可用时返回 false，由调用方走矢量直绘回退
function hudBlit(key, w, h, paint, x, y) {
    if (!window.WSStatic) return false;
    let item = null;
    try {
        item = window.WSStatic.get(key, w, h, paint);
    } catch (e) {
        item = null;
    }
    if (!item) return false;
    window.WSStatic.draw(ctx, item, x, y);
    return true;
}

function drawHudHpBase() {
    const b = HUD_HP_BASE;
    if (hudBlit('hud:hp-base', b.w, b.h, paintHpHudBase, b.x, b.y)) return;
    paintHpHudBase(ctx, b.w, b.h, b.x, b.y);
}

function drawHudShieldBase() {
    const b = HUD_SHIELD_BASE;
    if (hudBlit('hud:shield-base', b.w, b.h, paintShieldHudBase, b.x, b.y)) return;
    paintShieldHudBase(ctx, b.w, b.h, b.x, b.y);
}

function drawHudIconFrame(key, w, h, color, border, x, y) {
    const paint = (g, cw, ch) => paintIconFrame(g, cw, ch, color, border);
    if (hudBlit('hud:iconframe:' + key, w, h, paint, x, y)) return;
    paintIconFrame(ctx, w, h, color, border, x, y);
}

// ========== UI 渲染（独立于场景） ==========
function drawUI() {
    // 天赋 / 成就界面优先
    if (talentOpen) {
        if (typeof drawTalentTree === 'function') { drawTalentTree(); return; }
    }
    if (achievementOpen) {
        if (typeof drawAchievements === 'function') { drawAchievements(); return; }
    }

    // ---------- 左上角 HP 条 ----------
    let hpw = 180, hph = 14, hpp = Math.min(1, Math.max(0, playerHP / currentMaxHp));
    // 静态底图（黑底板 + HP 标签 + 内槽）走离屏缓存，动态血条与数值仍每帧实时绘制
    drawHudHpBase();

    const gradient = ctx.createLinearGradient(40, 0, 40 + (hpw - 44) * hpp, 0);
    if (hpp > 0.5) {
        gradient.addColorStop(0, '#2ecc71');
        gradient.addColorStop(1, '#27ae60');
    } else if (hpp > 0.25) {
        gradient.addColorStop(0, '#f39c12');
        gradient.addColorStop(1, '#e67e22');
    } else {
        gradient.addColorStop(0, '#e74c3c');
        gradient.addColorStop(1, '#c0392b');
    }
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.roundRect(40, 13, (hpw - 44) * hpp, hph, 6);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = 'bold 11px "Segoe UI", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.floor(playerHP)} / ${currentMaxHp}`, 40 + (hpw - 44) / 2, 23);
    ctx.textAlign = 'start';

    // ---------- 科技盾牌充能条 ----------
    if (window.hasTechShield) {
        const shx = 10, shy = 34, shw = hpw, shh = 10;
        // 静态底图（黑底板 + 内槽）走离屏缓存，充能比例与百分比文本仍每帧实时绘制
        drawHudShieldBase();
        const charge = Math.min(1, Math.max(0, (window.shieldCharge || 0) / 100));
        if (charge > 0) {
            const g2 = ctx.createLinearGradient(shx + 26, 0, shx + 26 + (shw - 34) * charge, 0);
            g2.addColorStop(0, '#33ccff');
            g2.addColorStop(1, '#66ffff');
            ctx.fillStyle = g2;
            ctx.beginPath();
            ctx.roundRect(shx + 26, shy + 3, (shw - 34) * charge, shh, 5);
            ctx.fill();
        }
        ctx.fillStyle = window.shieldActive ? 'rgba(120,255,255,0.95)' : 'rgba(255,255,255,0.85)';
        ctx.font = 'bold 10px "Segoe UI", monospace';
        ctx.textAlign = 'center';
        const label = window.shieldActive ? '🛡 护盾激活' : ('🛡 充能 ' + Math.floor(window.shieldCharge || 0) + '%');
        ctx.fillText(label, shx + 26 + (shw - 34) / 2, shy + shh + 4);
        ctx.textAlign = 'start';
    }

    // ---------- 右上角装备图标 ----------
    const iconSize = 36, weaponSize = 40, spacing = 6, rightMargin = 12, topY = 10;
    let weaponX = VIEW_W - weaponSize - rightMargin;
    let crossX = weaponX - iconSize - spacing;
    let maskX = crossX - iconSize - spacing;
    if (maskX < 0) { let offset = -maskX; maskX += offset; crossX += offset; weaponX += offset; }

    if (window.hasClownMask) {
        const y = topY;
        // 图标底框走离屏缓存（位置随分辨率固定、样式恒定），图标本体与文字仍实时绘制
        drawHudIconFrame('mask', iconSize + 4, iconSize + 4, 'rgba(255,50,50,0.08)', 'rgba(255,50,50,0.2)', maskX - 2, y - 2);
        const maskImg = getCachedImage('../公用文件/图片/装备/其他/小丑面具.png');
        if (maskImg.complete && maskImg.naturalWidth > 0) {
            ctx.drawImage(maskImg, maskX, y, iconSize, iconSize);
        } else {
            ctx.fillStyle = '#ff4444';
            ctx.font = '24px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('🤡', maskX + iconSize / 2, y + iconSize - 4);
            ctx.textAlign = 'start';
        }
        ctx.fillStyle = 'rgba(255,100,100,0.6)';
        ctx.font = '8px "Segoe UI", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('面具', maskX + iconSize / 2, y + iconSize + 14);
        ctx.textAlign = 'start';
    }

    if (window.hasCross) {
        const y = topY;
        // 图标底框走离屏缓存，图标本体与文字仍实时绘制
        drawHudIconFrame('cross', iconSize + 4, iconSize + 4, 'rgba(255,215,0,0.08)', 'rgba(255,215,0,0.15)', crossX - 2, y - 2);
        const crossImg = getCachedImage('../公用文件/图片/装备/增益/十字架.png');
        if (crossImg.complete && crossImg.naturalWidth > 0) {
            ctx.drawImage(crossImg, crossX, y, iconSize, iconSize);
        } else {
            ctx.fillStyle = '#ffdd44';
            ctx.font = '24px monospace';
            ctx.textAlign = 'center';
            ctx.fillText('✝', crossX + iconSize / 2, y + iconSize - 4);
            ctx.textAlign = 'start';
        }
        ctx.fillStyle = 'rgba(68,255,136,0.6)';
        ctx.font = '8px "Segoe UI", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('十字', crossX + iconSize / 2, y + iconSize + 14);
        ctx.textAlign = 'start';
    }

    if (typeof currentWeapon !== 'undefined' && currentWeapon && currentWeapon.icon) {
        const y = topY;
        // 武器图标底框（无描边）走离屏缓存，图标本体与文字仍实时绘制
        drawHudIconFrame('weapon', weaponSize + 4, weaponSize + 4, 'rgba(255,215,0,0.06)', null, weaponX - 2, y - 2);
        let weaponImg = getCachedImage(currentWeapon.icon);
        if (weaponImg.complete && weaponImg.naturalWidth > 0) {
            ctx.drawImage(weaponImg, weaponX, y, weaponSize, weaponSize);
        } else {
            ctx.fillStyle = 'rgba(255,215,0,0.3)';
            ctx.font = '10px "Segoe UI", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(currentWeapon.name || '武器', weaponX + weaponSize / 2, y + weaponSize / 2 + 4);
            ctx.textAlign = 'start';
        }
        ctx.fillStyle = 'rgba(255,215,0,0.5)';
        ctx.font = '8px "Segoe UI", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('武器', weaponX + weaponSize / 2, y + weaponSize + 14);
        ctx.textAlign = 'start';
    }

    drawHotbar();
    if (typeof drawDragLayer === 'function') drawDragLayer();
    // ===== 近战粒子：已移到 render-scene.js 的世界层绘制（需扣相机偏移），此处仅推进粒子状态 =====
    if (typeof updateParticles === 'function') updateParticles();

    // ---------- 消息提示 ----------
    if (window.inventoryMessage) {
        // 提示框底图（尺寸恒定 280×32）走离屏缓存，文本仍每帧实时绘制
        const msgBoxX = VIEW_W / 2 - 140, msgBoxY = VIEW_H - 80;
        if (!hudBlit('hud:msgbox', 280, 32, paintMsgBox, msgBoxX, msgBoxY)) {
            paintMsgBox(ctx, 280, 32, msgBoxX, msgBoxY);
        }
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.font = '13px "Segoe UI", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(window.inventoryMessage, VIEW_W / 2, VIEW_H - 60);
        ctx.textAlign = 'start';
    }

    // ---------- 游戏结束遮罩 ----------
    if (gameOver) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 48px "Segoe UI", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('游戏结束', VIEW_W / 2, VIEW_H / 2);
        ctx.textAlign = 'start';
    }
}

// 兼容旧调用
function draw() {
    drawScene();
    drawUI();
}