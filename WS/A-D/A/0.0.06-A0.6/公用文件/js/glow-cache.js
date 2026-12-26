/* =====================================================================
 * glow-cache.js —— 发光 / 投影效果的预渲染贴图缓存（优化报告 4.3）
 *
 * 背景：
 *   Canvas 2D 的 shadowBlur 需要在每帧对路径重新做一次高斯模糊，
 *   代价随模糊半径与覆盖面积线性上升，是全工程最主要的帧率开销。
 *   原实现共 20 处（render-scene.js 9 / tutorial.js 5 / newbie.js 5 /
 *   game-loop.js 1），刀光、冲击波、命中闪光、状态光晕全部逐帧 save+blur。
 *
 * 做法：
 *   把「形状 + 发光」一次性画进离屏 canvas 缓存起来（生成时仍用 shadowBlur，
 *   但只执行一次），之后每帧只做一次 drawImage 合成，开销下降一到两个数量级，
 *   同时视觉效果与原实现完全一致（不是重画一套近似效果）。
 *   纯圆形光晕另走径向渐变贴图（radial），不依赖 shadowBlur。
 *
 * 关键约束：
 *   1) 贴图按 dpr 放大生成，保证 2x/3x 屏上放大后依然清晰（不引入额外模糊）；
 *   2) 缓存键包含当前 dpr，resize 改变 dpr 时自动失效重建；
 *   3) 缓存容量有上限，超出后整体清空重建，避免长局内无限增长。
 * ===================================================================== */
window.WSGlow = (function () {
    'use strict';

    var pool = Object.create(null);
    var LIMIT = 200;
    var F = 1;

    /* 重新读取 dpr（上限 2，与 constants.js 的 WS_DPR_MAX 口径一致）；
       dpr 变化时清空缓存，避免用低分辨率贴图在高分屏上被放大。 */
    function refreshDpr() {
        var f = Math.min(window.devicePixelRatio || 1, 2);
        if (!(f > 0)) f = 1;
        if (f !== F) {
            F = f;
            pool = Object.create(null);
        }
        return F;
    }

    /* 把任意 CSS 颜色（#hex / rgb() / rgba() / 颜色关键字）转成同色但 alpha=0 */
    var probe = null;
    function alphaZero(color) {
        var s = String(color === undefined || color === null ? '#ffffff' : color).trim();
        if (s.charAt(0) === '#') {
            var hex = s.slice(1);
            if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
            var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
            if (isNaN(r) || isNaN(g) || isNaN(b)) return 'rgba(255,255,255,0)';
            return 'rgba(' + r + ',' + g + ',' + b + ',0)';
        }
        var m = s.match(/^rgba?\(([^)]+)\)$/i);
        if (m) {
            var p = m[1].split(',');
            var rr = parseFloat(p[0]) || 0, gg = parseFloat(p[1]) || 0, bb = parseFloat(p[2]) || 0;
            return 'rgba(' + rr + ',' + gg + ',' + bb + ',0)';
        }
        if (s === 'transparent') return 'rgba(0,0,0,0)';
        /* 颜色关键字（orange / gold 等）：借 1×1 画布让浏览器规范化成 #rrggbb */
        try {
            if (!probe) { probe = document.createElement('canvas'); probe.width = 1; probe.height = 1; }
            var pg = probe.getContext('2d');
            pg.fillStyle = '#000000';
            pg.fillStyle = s;
            var norm = String(pg.fillStyle);
            if (norm.charAt(0) === '#') return alphaZero(norm);
            return 'rgba(0,0,0,0)';
        } catch (e) {
            return 'rgba(0,0,0,0)';
        }
    }

    function trim() {
        var n = 0, k;
        for (k in pool) n++;
        if (n > LIMIT) pool = Object.create(null);
    }

    /* 通用：预渲染「形状 + shadowBlur 发光 / 投影」
     * 参数：
     *   key       缓存键（同形状同参数复用同一贴图）
     *   shapeW/H  形状自身尺寸（逻辑像素）
     *   pad       四周留白，需容纳阴影扩散（一般取 blur 的 1~1.5 倍）
     *   blur      shadowBlur 半径（逻辑像素，生成时按 dpr 放大一次）
     *   shadow    shadowColor
     *   paint(g)  绘制形状，坐标原点已平移到形状左上角
     * 返回：{ cv, w, h, pad }，绘制位置 = 形状左上角各偏移 pad
     */
    function sprite(key, shapeW, shapeH, pad, blur, shadow, paint) {
        refreshDpr();
        var k = key + '|f' + F;
        var hit = pool[k];
        if (hit) return hit;
        var w = shapeW + pad * 2, h = shapeH + pad * 2;
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w * F));
        cv.height = Math.max(1, Math.round(h * F));
        var g = cv.getContext('2d');
        g.scale(F, F);
        g.translate(pad, pad);
        if (blur > 0) {
            g.shadowColor = shadow || 'rgba(255,255,255,0.6)';
            g.shadowBlur = blur * F;
        } else {
            g.shadowBlur = 0;
        }
        paint(g, shapeW, shapeH);
        var item = { cv: cv, w: w, h: h, pad: pad };
        trim();
        pool[k] = item;
        return item;
    }

    /* 径向渐变光斑贴图：中心实色、外缘透明（不依赖 shadowBlur） */
    function radial(color, diameter) {
        refreshDpr();
        var d = Math.max(4, Math.round(diameter));
        var k = 'radial|' + String(color) + '|' + d + '|' + F;
        var hit = pool[k];
        if (hit) return hit;
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(d * F));
        cv.height = Math.max(1, Math.round(d * F));
        var g = cv.getContext('2d');
        g.scale(F, F);
        var r = d / 2;
        var rg = g.createRadialGradient(r, r, 0, r, r, r);
        var z = alphaZero(color);
        rg.addColorStop(0, color);
        rg.addColorStop(0.32, color);
        rg.addColorStop(0.7, z);
        rg.addColorStop(1, z);
        g.fillStyle = rg;
        g.beginPath();
        g.arc(r, r, r, 0, Math.PI * 2);
        g.fill();
        var item = { cv: cv, w: d, h: d, pad: 0 };
        trim();
        pool[k] = item;
        return item;
    }

    /* 画一个光斑（替代「实心圆 + shadowBlur」这类效果）
     * additive=true 时用 globalCompositeOperation='lighter' 叠加，更接近发光观感 */
    function blob(ctx, x, y, radius, color, alpha, additive) {
        if (!ctx || !(radius > 0)) return;
        var s = radial(color, radius * 2);
        var a = (alpha === undefined || alpha === null) ? 1 : alpha;
        var prevA = ctx.globalAlpha, prevOp = ctx.globalCompositeOperation;
        ctx.globalAlpha = prevA * a;
        if (additive !== false) ctx.globalCompositeOperation = 'lighter';
        ctx.drawImage(s.cv, x - radius, y - radius, s.w, s.h);
        ctx.globalAlpha = prevA;
        ctx.globalCompositeOperation = prevOp;
    }

    /* 绘制预渲染贴图：x/y 传入「形状左上角」坐标，函数自动内缩 pad */
    function draw(ctx, item, x, y, alpha) {
        if (!ctx || !item) return;
        var a = (alpha === undefined || alpha === null) ? 1 : alpha;
        if (a === 1) {
            ctx.drawImage(item.cv, x - item.pad, y - item.pad, item.w, item.h);
        } else {
            var prev = ctx.globalAlpha;
            ctx.globalAlpha = prev * a;
            ctx.drawImage(item.cv, x - item.pad, y - item.pad, item.w, item.h);
            ctx.globalAlpha = prev;
        }
    }

    function clear() { pool = Object.create(null); }

    return {
        sprite: sprite,
        radial: radial,
        blob: blob,
        draw: draw,
        clear: clear,
        dpr: refreshDpr
    };
})();
