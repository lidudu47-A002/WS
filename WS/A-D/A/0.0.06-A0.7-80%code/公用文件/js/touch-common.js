/* =====================================================================
 * touch-common.js —— 触屏兼容公共引擎（布局 / 缩放 / 样式 / 设置面板）
 *
 * 设计原则：
 *  1) 只有触屏设备才会创建 UI（WSTouch.isTouchDevice() 为 true），
 *     桌面浏览器不会出现任何触屏元素，键鼠手感保持不变；
 *  2) 摇杆位置（视口归一化坐标）与按键缩放统一存放在 localStorage，
 *     由 WSTouch 广播给各页面注册的重排回调，实现"即时生效 + 持久化"；
 *  3) 全部样式集中在 injectCSS() 注入，各页面不再复制粘贴；
 *  4) 提供 makeBtn / makeStick / makeMenu 三个工厂：主游戏、BOSS 战、
 *     新手关共用同一套半透明外观与缩放规则。
 *
 * 暴露：window.WSTouch
 * ===================================================================== */
(function () {
    'use strict';
    if (window.WSTouch) return;

    var STORAGE_KEY = 'ws_touch_layout_v1';
    /* stickX / stickY 为摇杆中心在视口中的归一化坐标（0~1），可被玩家拖动修改 */
    var DEFAULTS = {
        stickX: 0.17,
        stickY: 0.74,
        scale: 1,
        alpha: 0.82
    };

    function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

    /* ------------------------------------------------------------------
     * 设备检测：ontouchstart / maxTouchPoints / pointer:coarse 三选二以上
     * ------------------------------------------------------------------ */
    function detectTouch() {
        try {
            var ua = navigator.userAgent || '';
            var mobileUA = /Android|iPhone|iPod|iPad|Windows Phone|HarmonyOS|Mobile|Tablet|Touch/i.test(ua);
            /* iPadOS 13+ 的 UA 伪装成 Macintosh，用触点数区分 */
            var iPadOS = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
            var hasTouch = (navigator.maxTouchPoints || 0) > 0 || ('ontouchstart' in window);
            var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
            return ((mobileUA || iPadOS) && (hasTouch || coarse)) || (hasTouch && coarse);
        } catch (e) {
            return false;
        }
    }

    var IS_TOUCH = detectTouch();

    /* ------------------------------------------------------------------
     * 样式（每条规则合成一行，最终 join('') 成一份完整 CSS）
     * ------------------------------------------------------------------ */
    var CSS = [
        /* 样式分块：摇杆 / 圆形按钮 / 矩形小按钮（顶部菜单/设置） / 功能菜单面板 / 布局设置面板 / 通用"✕ 关闭"按钮：面板本身没有可点关闭入口时自动出现 / 触屏下弹窗自适应：面板不溢出屏幕，关闭按钮始终留在可点区域 / 弹窗打开时淡出触屏 UI，避免误触 / 移动端页面通用适配 */
        '#ws-touch-root{position:fixed;left:0;top:0;right:0;bottom:0;z-index:9000;pointer-events:none;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;font-family:system-ui,-apple-system,"Microsoft YaHei","PingFang SC",sans-serif}#ws-touch-root *{box-sizing:border-box}.ws-joy{position:fixed;border-radius:50%;pointer-events:auto;touch-action:none;transform:translate(-50%,-50%);background:radial-gradient(circle at 50% 45%,rgba(12,18,28,.10),rgba(10,14,22,.32));border:2px solid rgba(160,200,255,.32);box-shadow:inset 0 0 22px rgba(0,0,0,.42);opacity:var(--ws-touch-alpha,.82);transition:opacity .18s ease,box-shadow .12s ease}.ws-joy.active{border-color:rgba(190,225,255,.62);box-shadow:inset 0 0 26px rgba(90,150,220,.35),0 0 18px rgba(90,150,220,.22)}.ws-joy-knob{position:absolute;left:50%;top:50%;border-radius:50%;pointer-events:none;background:radial-gradient(circle at 34% 30%,rgba(210,232,255,.88),rgba(96,140,200,.66) 62%,rgba(40,60,92,.62));border:2px solid rgba(220,240,255,.46);box-shadow:0 4px 16px rgba(0,0,0,.45);transition:transform .04s linear}.ws-joy-hint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:10px;color:rgba(215,232,255,.5);letter-spacing:1px;pointer-events:none;white-space:nowrap}',
        '.ws-btn{position:fixed;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;line-height:1.05;color:rgba(234,244,255,.94);font-weight:700;letter-spacing:.5px;background:radial-gradient(circle at 36% 30%,rgba(70,100,150,.40),rgba(8,12,20,.40));border:1.5px solid rgba(160,200,255,.40);box-shadow:0 4px 14px rgba(0,0,0,.32);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);opacity:var(--ws-touch-alpha,.82);transition:transform .06s ease,background .1s ease,opacity .18s ease}.ws-btn.active{transform:scale(.93);opacity:1;background:radial-gradient(circle at 36% 30%,rgba(150,200,255,.72),rgba(40,70,120,.60));border-color:rgba(210,235,255,.8);box-shadow:0 0 16px rgba(120,180,255,.5)}.ws-btn-sub{font-size:9px;font-weight:500;opacity:.7;margin-top:2px;letter-spacing:0}.ws-pill{position:fixed;display:flex;align-items:center;justify-content:center;border-radius:12px;color:rgba(230,242,255,.92);font-weight:600;background:rgba(10,16,26,.42);border:1px solid rgba(160,200,255,.32);box-shadow:0 4px 12px rgba(0,0,0,.3);backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;opacity:var(--ws-touch-alpha,.82);transition:transform .06s ease,background .1s ease}.ws-pill.active{transform:scale(.94);background:rgba(120,170,240,.55)}.ws-menu{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);display:none;grid-template-columns:repeat(4,1fr);gap:10px;padding:14px;border-radius:16px;background:rgba(8,12,20,.66);border:1px solid rgba(160,200,255,.26);box-shadow:0 18px 50px rgba(0,0,0,.55);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);pointer-events:auto;touch-action:none;z-index:9200;max-width:min(84vw,440px);max-height:70vh;overflow-y:auto}',
        '.ws-menu.open{display:grid}.ws-menu .ws-mbtn{display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:12px;padding:10px 4px;font-size:13px;font-weight:600;color:rgba(232,244,255,.94);background:rgba(255,255,255,.06);border:1px solid rgba(160,200,255,.24);user-select:none;-webkit-user-select:none;touch-action:none;transition:background .1s ease,transform .06s ease}.ws-menu .ws-mbtn.active{background:rgba(120,170,240,.55);transform:scale(.95)}.ws-menu .ws-mbtn small{display:block;font-size:9px;opacity:.6;margin-top:2px;font-weight:400}.ws-menu-title{grid-column:1/-1;font-size:12px;color:rgba(200,220,245,.7);letter-spacing:1px;text-align:center;margin-bottom:2px}.ws-lp-ghost{position:fixed;left:0;top:0;right:0;bottom:0;z-index:9300;display:none;pointer-events:auto;touch-action:none;background:repeating-linear-gradient(0deg,rgba(120,180,255,.06) 0 1px,transparent 1px 42px),repeating-linear-gradient(90deg,rgba(120,180,255,.06) 0 1px,transparent 1px 42px)}',
        '.ws-lp-ghost.open{display:block}.ws-lp-tip{position:fixed;left:50%;top:calc(14px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:9400;padding:8px 16px;border-radius:999px;background:rgba(8,14,24,.82);border:1px solid rgba(150,190,255,.35);color:rgba(220,236,255,.92);font-size:13px;white-space:nowrap;pointer-events:none}.ws-lp{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:9500;display:none;width:min(90vw,380px);padding:18px;border-radius:18px;background:rgba(10,16,26,.94);border:1px solid rgba(150,190,255,.3);box-shadow:0 24px 60px rgba(0,0,0,.6);color:#e6f0ff;font-family:system-ui,-apple-system,"Microsoft YaHei","PingFang SC",sans-serif;pointer-events:auto;touch-action:auto}.ws-lp.open{display:block}.ws-lp h3{margin:0 0 4px;font-size:16px;letter-spacing:1px}.ws-lp .ws-lp-sub{margin:0 0 14px;font-size:12px;color:rgba(190,210,235,.65);line-height:1.5}',
        '.ws-lp-row{display:flex;align-items:center;gap:10px;margin-bottom:14px}.ws-lp-row label{flex:0 0 78px;font-size:13px;color:rgba(215,230,250,.9)}.ws-lp-row input[type=range]{flex:1;height:22px;accent-color:#6ba8ff}.ws-lp-row .val{flex:0 0 46px;text-align:right;font-size:12px;color:rgba(180,205,235,.85)}.ws-lp-actions{display:flex;gap:10px;margin-top:6px}.ws-lp-actions button{flex:1;padding:11px 0;border-radius:12px;font-size:14px;border:1px solid rgba(150,190,255,.32);background:rgba(255,255,255,.07);color:#e6f0ff}',
        '.ws-lp-actions button.primary{background:linear-gradient(135deg,rgba(96,130,255,.65),rgba(150,110,255,.55));border-color:rgba(150,180,255,.5)}.ws-close{position:fixed;left:10px;top:10px;z-index:9600;display:none;margin-left:env(safe-area-inset-left,0px);margin-top:env(safe-area-inset-top,0px);align-items:center;gap:6px;padding:0 15px;height:40px;border-radius:20px;background:rgba(8,14,24,.62);border:1.5px solid rgba(150,190,255,.5);color:rgba(230,242,255,.95);font-size:14px;font-weight:700;letter-spacing:1px;box-shadow:0 6px 18px rgba(0,0,0,.45);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;opacity:.85;transition:transform .06s ease,background .1s ease,opacity .1s ease}.ws-close.show{display:flex}.ws-close.active{transform:scale(.94);opacity:1;background:rgba(120,170,240,.62)}.ws-close-x{font-size:15px;line-height:1}html.ws-touch #gachaPanel{width:min(520px,calc(100vw - 16px)) !important;max-height:calc(100vh - 16px);overflow-y:auto}',
        'html.ws-touch #closeGachaBtn{font-size:26px !important;line-height:1;padding:2px 10px;min-width:40px;min-height:40px}html.ws-touch #petPanel{width:min(700px,calc(100vw - 16px)) !important;max-height:calc(100vh - 16px);overflow:auto !important}html.ws-touch #petPanel>*{min-width:0}html.ws-touch .shop-content{max-height:calc(100vh - 16px);overflow-y:auto}html.ws-touch #globalSettingsPanel{max-height:calc(100vh - 16px);overflow-y:auto}html.ws-touch .python-editor-panel .editor-container{max-height:calc(100vh - 16px);overflow-y:auto}',
        '#ws-touch-root.ws-dim .ws-btn,#ws-touch-root.ws-dim .ws-joy,#ws-touch-root.ws-dim .ws-pill{opacity:.10;pointer-events:none}html.ws-touch,html.ws-touch body{overscroll-behavior:none;-webkit-text-size-adjust:100%;touch-action:manipulation}html.ws-touch canvas{touch-action:none}',
    ].join('');

    var cssInjected = false;
    function injectCSS() {
        if (cssInjected) return;
        cssInjected = true;
        var st = document.createElement('style');
        st.id = 'ws-touch-style';
        st.textContent = CSS;
        (document.head || document.documentElement).appendChild(st);
    }

    /* ------------------------------------------------------------------
     * 布局状态
     * ------------------------------------------------------------------ */
    var layout = {};
    for (var dk in DEFAULTS) layout[dk] = DEFAULTS[dk];

    /* 只接受数字且 isFinite 的字段，写入前统一按区间钳制（读档与外部改值共用） */
    function readLayoutFields(src) {
        if (typeof src.stickX === 'number' && isFinite(src.stickX)) layout.stickX = clamp(src.stickX, 0.05, 0.95);
        if (typeof src.stickY === 'number' && isFinite(src.stickY)) layout.stickY = clamp(src.stickY, 0.08, 0.95);
        if (typeof src.scale === 'number' && isFinite(src.scale)) layout.scale = clamp(src.scale, 0.7, 1.6);
        if (typeof src.alpha === 'number' && isFinite(src.alpha)) layout.alpha = clamp(src.alpha, 0.4, 1);
    }

    function loadLayout() {
        try {
            var raw = wsSafeGet(STORAGE_KEY);
            if (raw) readLayoutFields(JSON.parse(raw));
        } catch (e) { /* 忽略损坏数据，回落到默认值 */ }
    }

    function saveLayout() {
        try { wsSafeSet(STORAGE_KEY, JSON.stringify(layout)); } catch (e) { }
    }

    var listeners = [];
    var applying = false;

    /* 快照遍历：遍历过程中回调增删不影响本轮，单个回调异常不外抛 */
    function callAll(list, arg) {
        var snapshot = list.slice();
        for (var i = 0; i < snapshot.length; i++) {
            try { snapshot[i](arg); } catch (e) { }
        }
    }

    function apply() {
        if (applying) return;
        applying = true;
        try {
            saveLayout();
            document.documentElement.style.setProperty('--ws-touch-alpha', String(layout.alpha));
            callAll(listeners, layout);
        } finally {
            applying = false;
        }
    }

    function register(fn) {
        if (typeof fn !== 'function') return;
        listeners.push(fn);
        try { fn(layout); } catch (e) { }
    }

    function setLayout(patch) {
        if (!patch) return;
        readLayoutFields(patch);
        apply();
    }

    function resetLayout() {
        for (var k in DEFAULTS) layout[k] = DEFAULTS[k];
        apply();
    }

    /* ------------------------------------------------------------------
     * 根容器
     * ------------------------------------------------------------------ */
    var root = null;
    function whenBodyReady(fn) {
        if (document.body) { fn(); return; }
        document.addEventListener('DOMContentLoaded', fn, { once: true });
    }

    /* 元素创建：tag + 可选 class / 父节点 / 文本 */
    function mkEl(tag, cls, parent, text) {
        var el = document.createElement(tag);
        if (cls) el.className = cls;
        if (text !== undefined) el.textContent = text;
        if (parent) parent.appendChild(el);
        return el;
    }

    /* 在 TouchList（或普通数组）里按 identifier 找触点，找不到返回 null */
    function findTouch(list, identifier) {
        for (var i = 0; list && i < list.length; i++) {
            if (list[i].identifier === identifier) return list[i];
        }
        return null;
    }

    function ensureRoot() {
        if (root && root.parentNode) return root;
        injectCSS();
        whenBodyReady(function () { document.documentElement.classList.add('ws-touch'); });
        if (!document.body) return null;
        root = document.getElementById('ws-touch-root');
        if (!root) {
            root = mkEl('div', '', document.body);
            root.id = 'ws-touch-root';
            document.documentElement.classList.add('ws-touch');
            document.body.classList.add('ws-touch');
            root.style.setProperty('--ws-touch-alpha', String(layout.alpha));
        }
        return root;
    }

    /* ------------------------------------------------------------------
     * 工厂：按钮
     * opts = { id, label, sub, size, right, bottom, top, left, chart(圆形/矩形),
     *          onDown, onUp, onClick, disabled }
     * ------------------------------------------------------------------ */
    function bindPress(el, onDown, onUp) {
        var pressed = false;

        function down(ev) {
            if (pressed) return;
            pressed = true;
            el.classList.add('active');
            if (onDown) { try { onDown(el); } catch (e) { } }
        }
        function up() {
            if (!pressed) return;
            pressed = false;
            el.classList.remove('active');
            if (onUp) { try { onUp(el); } catch (e) { } }
        }
        /* 触摸事件一律吃掉默认行为与冒泡，避免连带触发页面滚动与父级点击 */
        function swallow(ev) { ev.preventDefault(); ev.stopPropagation(); }

        el.addEventListener('touchstart', function (ev) { swallow(ev); down(ev); }, { passive: false });
        el.addEventListener('touchend', function (ev) { swallow(ev); up(ev); }, { passive: false });
        el.addEventListener('touchcancel', function (ev) { ev.preventDefault(); up(ev); }, { passive: false });
        /* 鼠标兜底：便于桌面端调试（桌面端默认不会创建 UI） */
        el.addEventListener('mousedown', function (ev) { ev.preventDefault(); down(ev); });
        el.addEventListener('mouseup', function (ev) { up(ev); });
        el.addEventListener('mouseleave', function () { up(); });

        return { down: down, up: up };
    }

    /* 把 right / bottom / left / top 按当前缩放换算成带安全区的 calc 定位 */
    function placeSides(el, opts, s) {
        var sides = ['right', 'bottom', 'left', 'top'];
        for (var i = 0; i < sides.length; i++) {
            var side = sides[i];
            if (typeof opts[side] === 'number') el.style[side] = 'calc(' + Math.round(opts[side] * s) + 'px + env(safe-area-inset-' + side + ',0px))';
        }
    }

    function makeBtn(opts) {
        opts = opts || {};
        var r = ensureRoot();
        if (!r) return null;

        var el = mkEl('div', (opts.pill ? 'ws-pill' : 'ws-btn'));
        if (opts.cls) el.className += ' ' + opts.cls;
        el.dataset.wsId = opts.id || '';
        el.dataset.wsSize = String(opts.size || 64);

        var main = mkEl('span', '', el, opts.label || '');
        if (opts.sub) mkEl('span', 'ws-btn-sub', el, opts.sub);
        r.appendChild(el);

        function place() {
            var s = layout.scale;
            if (opts.pill) {
                var h = Math.round((opts.size || 40) * s);
                el.style.height = h + 'px';
                el.style.width = Math.round((opts.width || (opts.size || 40) * 2.1) * s) + 'px';
                el.style.fontSize = Math.max(11, Math.round(h * 0.36)) + 'px';
            } else {
                var sz = Math.round((opts.size || 64) * s);
                el.style.width = sz + 'px';
                el.style.height = sz + 'px';
                el.style.fontSize = Math.max(11, Math.round(sz * 0.30)) + 'px';
            }
            placeSides(el, opts, s);
            if (opts.zIndex) el.style.zIndex = String(opts.zIndex);
        }
        place();

        var press = bindPress(el, function () {
            if (opts.onDown) opts.onDown(el);
            if (opts.onClick) opts.onClick(el);
        }, function () {
            if (opts.onUp) opts.onUp(el);
        });

        register(place);

        return {
            el: el,
            pressDown: function () { press.down(); },
            pressUp: function () { press.up(); },
            setLabel: function (t) { main.textContent = t; },
            setVisible: function (v) { el.style.display = v ? '' : 'none'; },
            place: place
        };
    }

    /* ------------------------------------------------------------------
     * 工厂：摇杆（只输出归一化 axis，业务方自行决定取哪些分量）
     * opts = { radius, maxR, deadzone, onMove }
     * ------------------------------------------------------------------ */
    function makeStick(opts) {
        opts = opts || {};
        var r = ensureRoot();
        if (!r) return null;

        var base = mkEl('div', 'ws-joy', r);
        var knob = mkEl('div', 'ws-joy-knob', base);
        if (opts.hint) mkEl('div', 'ws-joy-hint', base, opts.hint);

        var axis = { x: 0, y: 0 };
        var touchId = null;
        var maxR = 52;
        var deadzone = typeof opts.deadzone === 'number' ? opts.deadzone : 0.18;
        var center = { x: 0, y: 0 };

        function place() {
            var s = layout.scale;
            var radius = (opts.radius || 66) * s;
            maxR = (opts.maxR || 52) * s;
            var cx = clamp(window.innerWidth * layout.stickX, radius + 4, Math.max(radius + 4, window.innerWidth - radius - 4));
            var cy = clamp(window.innerHeight * layout.stickY, radius + 4, Math.max(radius + 4, window.innerHeight - radius - 4));
            center.x = cx;
            center.y = cy;
            base.style.width = (radius * 2) + 'px';
            base.style.height = (radius * 2) + 'px';
            base.style.left = cx + 'px';
            base.style.top = cy + 'px';
            var kw = Math.round(radius * 0.92);
            knob.style.width = kw + 'px';
            knob.style.height = kw + 'px';
            knob.style.marginLeft = Math.round(-kw / 2) + 'px';
            knob.style.marginTop = Math.round(-kw / 2) + 'px';
            knob.style.transform = 'translate(' + (axis.x * maxR).toFixed(1) + 'px,' + (axis.y * maxR).toFixed(1) + 'px)';
        }

        function emit() {
            if (opts.onMove) { try { opts.onMove(axis); } catch (e) { } }
        }

        function moveAt(clientX, clientY) {
            var dx = clientX - center.x;
            var dy = clientY - center.y;
            var d = Math.sqrt(dx * dx + dy * dy);
            var k = d > maxR ? maxR / d : 1;
            dx *= k;
            dy *= k;
            knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
            var nx = dx / maxR;
            var ny = dy / maxR;
            axis.x = Math.abs(nx) < deadzone ? 0 : nx;
            axis.y = Math.abs(ny) < deadzone ? 0 : ny;
            emit();
        }

        function reset() {
            touchId = null;
            axis.x = 0;
            axis.y = 0;
            base.classList.remove('active');
            knob.style.transform = 'translate(0px,0px)';
            emit();
        }

        base.addEventListener('touchstart', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            if (touchId !== null) return;
            var t = ev.changedTouches && ev.changedTouches[0];
            if (!t) return;
            touchId = t.identifier;
            base.classList.add('active');
            /* 按下点与中心不同时，先补偿到中心再动，避免"突然跳一下" */
            moveAt(t.clientX, t.clientY);
        }, { passive: false });

        document.addEventListener('touchmove', function (ev) {
            var t = findTouch(ev.changedTouches, touchId);
            if (!t) return;
            /* 摇杆按下后拖出底盘区域依然有效（监听挂在 document 上） */
            if (ev.cancelable) ev.preventDefault();
            moveAt(t.clientX, t.clientY);
        }, { passive: false });

        function endHandler(ev) {
            if (findTouch(ev.changedTouches, touchId)) reset();
        }
        document.addEventListener('touchend', endHandler);
        document.addEventListener('touchcancel', endHandler);

        /* 鼠标兜底（桌面调试） */
        base.addEventListener('mousedown', function (ev) {
            ev.preventDefault();
            base.classList.add('active');
            moveAt(ev.clientX, ev.clientY);
            function mm(e2) { moveAt(e2.clientX, e2.clientY); }
            function mu() {
                document.removeEventListener('mousemove', mm);
                document.removeEventListener('mouseup', mu);
                reset();
            }
            document.addEventListener('mousemove', mm);
            document.addEventListener('mouseup', mu);
        });

        place();
        register(place);

        return {
            el: base,
            axis: axis,
            reset: reset,
            place: place,
            maxRadius: function () { return maxR; }
        };
    }

    /* ------------------------------------------------------------------
     * 工厂：功能菜单（网格面板）
     * items = [{ label, sub, onClick }]
     * ------------------------------------------------------------------ */
    function makeMenu(opts) {
        opts = opts || {};
        var r = ensureRoot();
        if (!r) return null;

        var panel = mkEl('div', 'ws-menu');
        if (opts.id) panel.id = opts.id;
        if (opts.title) mkEl('div', 'ws-menu-title', panel, opts.title);

        (opts.items || []).forEach(function (item) {
            var b = mkEl('div', 'ws-mbtn', panel);
            mkEl('span', '', b, item.label || '');
            if (item.sub) mkEl('small', '', b, item.sub);
            bindPress(b, function () {
                if (item.onDown) item.onDown();
                if (item.onClick) item.onClick();
            }, function () {
                if (item.onUp) item.onUp();
            });
        });

        r.appendChild(panel);

        function open() { panel.classList.add('open'); }
        function close() { panel.classList.remove('open'); }
        function toggle() {
            if (panel.classList.contains('open')) close(); else open();
        }
        function isOpen() { return panel.classList.contains('open'); }

        return { el: panel, open: open, close: close, toggle: toggle, isOpen: isOpen };
    }

    /* ------------------------------------------------------------------
     * 自定义布局面板（摇杆位置拖动 + 按键大小滑块 + 透明度 + 恢复默认）
     * ------------------------------------------------------------------ */
    var lp = null, ghost = null, tipEl = null;

    function buildLayoutPanel() {
        if (lp) return;
        var r = ensureRoot();
        if (!r) return;

        ghost = mkEl('div', 'ws-lp-ghost', document.body);
        tipEl = mkEl('div', 'ws-lp-tip', document.body, '在屏幕任意位置点按或拖动 → 移动摇杆位置');
        lp = mkEl('div', 'ws-lp', document.body);
        lp.innerHTML = ['<h3>触屏自定义布局</h3>',
            '<div class="ws-lp-sub">点击/拖动屏幕即时调整摇杆位置，滑块调整按键大小，全部设置自动保存。</div>',
            '<div class="ws-lp-row"><label>按键大小</label><input type="range" id="wsLpScale" min="70" max="160" step="5"><span class="val" id="wsLpScaleVal"></span></div>',
            '<div class="ws-lp-row"><label>透明度</label><input type="range" id="wsLpAlpha" min="40" max="100" step="5"><span class="val" id="wsLpAlphaVal"></span></div>',
            '<div class="ws-lp-row"><label>摇杆位置</label><span class="val" id="wsLpPosVal" style="flex:1;text-align:left"></span></div>',
            '<div class="ws-lp-actions"><button id="wsLpReset">恢复默认</button><button id="wsLpDone" class="primary">完成</button></div>'].join('');

        function pick(sel) { return lp.querySelector(sel); }
        var scale = pick('#wsLpScale');
        var scaleVal = pick('#wsLpScaleVal');
        var alpha = pick('#wsLpAlpha');
        var alphaVal = pick('#wsLpAlphaVal');
        var posVal = pick('#wsLpPosVal');

        function scaleText() { return Math.round(layout.scale * 100) + '%'; }
        function alphaText() { return Math.round(layout.alpha * 100) + '%'; }
        function syncUI() {
            scale.value = String(Math.round(layout.scale * 100));
            scaleVal.textContent = scaleText();
            alpha.value = String(Math.round(layout.alpha * 100));
            alphaVal.textContent = alphaText();
            posVal.textContent = 'X ' + Math.round(layout.stickX * 100) + '% · Y ' + Math.round(layout.stickY * 100) + '%';
        }
        syncUI();
        register(syncUI);

        scale.addEventListener('input', function () {
            layout.scale = clamp(parseInt(scale.value, 10) / 100, 0.7, 1.6);
            scaleVal.textContent = scaleText();
            apply();
        });
        alpha.addEventListener('input', function () {
            layout.alpha = clamp(parseInt(alpha.value, 10) / 100, 0.4, 1);
            alphaVal.textContent = alphaText();
            apply();
        });
        pick('#wsLpReset').addEventListener('click', function () {
            resetLayout();
            syncUI();
        });
        pick('#wsLpDone').addEventListener('click', function () {
            closeLayoutPanel();
        });

        /* 在网格层上拖动 → 设定摇杆中心 */
        function placeStickFrom(clientX, clientY) {
            layout.stickX = clamp(clientX / Math.max(1, window.innerWidth), 0.05, 0.95);
            layout.stickY = clamp(clientY / Math.max(1, window.innerHeight), 0.08, 0.95);
            apply();
            syncUI();
        }
        var pointing = false;
        ghost.addEventListener('touchstart', function (ev) {
            ev.preventDefault();
            pointing = true;
            var t = ev.changedTouches[0];
            if (t) placeStickFrom(t.clientX, t.clientY);
        }, { passive: false });
        ghost.addEventListener('touchmove', function (ev) {
            if (!pointing) return;
            ev.preventDefault();
            var t = ev.changedTouches[0];
            if (t) placeStickFrom(t.clientX, t.clientY);
        }, { passive: false });
        ghost.addEventListener('touchend', function () { pointing = false; });
        ghost.addEventListener('mousedown', function (ev) {
            ev.preventDefault();
            pointing = true;
            placeStickFrom(ev.clientX, ev.clientY);
        });
        ghost.addEventListener('mousemove', function (ev) {
            if (pointing) placeStickFrom(ev.clientX, ev.clientY);
        });
        ghost.addEventListener('mouseup', function () { pointing = false; });
    }

    function openLayoutPanel() {
        if (!IS_TOUCH) return;
        buildLayoutPanel();
        if (!lp) return;
        lp.classList.add('open');
        ghost.classList.add('open');
        tipEl.style.display = '';
        document.documentElement.classList.add('ws-layout-editing');
    }

    function closeLayoutPanel() {
        if (!lp) return;
        lp.classList.remove('open');
        ghost.classList.remove('open');
        tipEl.style.display = 'none';
        document.documentElement.classList.remove('ws-layout-editing');
        saveLayout();
    }

    function isLayoutPanelOpen() {
        return !!(lp && lp.classList.contains('open'));
    }

    /* ==================================================================
     * 面板"点空白即退出"统一引擎
     * ------------------------------------------------------------------
     * 各页面把面板登记进来（isOpen / close / el 或 hit / ownClose），
     * 触屏上：
     *   1) 点击面板之外（遮罩 / 空白区域）→ 关闭最上层已打开的面板；
     *   2) 从面板内部拖到外部再松手 → 不关闭（位移超过阈值一律视为拖动）；
     *   3) 点击面板内部 → 不关闭，交给面板自身的点击逻辑；
     *   4) 没有自带关闭入口的面板，自动显示一个半透明"✕ 关闭"按钮，
     *      贴在画布（或面板）左上角安全区，不会压到摇杆与攻击键。
     * 桌面端不注册任何监听，键鼠行为零变化。
     * ================================================================== */
    var panelDefs = [];
    var panelHooks = [];
    var closeBtn = null;
    var closeBtnOwner = null;
    var watchTimer = 0;         /* 非 0 表示面板观察已启动（X1 P1：不再持有定时器句柄） */
    var closeBtnShown = false;  /* 关闭按钮当前是否可见，用于跳过重复的 DOM 写入 */
    var TAP_SLOP = 14;          /* 位移阈值：超过即视为拖动，不判定为"点空白" */

    /* ---- 统一帧同步链（X1 P1：取代 setInterval 轮询 ---------------------
     * 全部触屏层的状态同步都挂到这一条 requestAnimationFrame 链上，与主循环
     * 共用同一时间源，收益：
     *   1) 页面不可见时浏览器不派发 rAF，不会像 setInterval 那样在后台
     *      继续唤醒定时器，空闲时不产生任何额外唤醒；
     *   2) 回调方各自做脏检查，状态未变化时不写 DOM、不读布局；
     *   3) 链上无回调时自动停止，不残留帧请求。
     * ------------------------------------------------------------------ */
    var frameCbs = [];
    var frameRaf = 0;

    function frameLoop() {
        frameRaf = 0;
        if (!document.hidden) callAll(frameCbs);
        if (frameCbs.length && !frameRaf) frameRaf = requestAnimationFrame(frameLoop);
    }

    function frameTick(fn) {
        if (typeof fn !== 'function') return function () { };
        if (frameCbs.indexOf(fn) !== -1) return function () { };
        frameCbs.push(fn);
        if (typeof requestAnimationFrame === 'function') {
            if (!frameRaf) frameRaf = requestAnimationFrame(frameLoop);
        } else {
            /* 极端环境无 rAF：退化为一次即时同步，不留定时器 */
            try { fn(); } catch (e) { }
        }
        return function () {
            var k = frameCbs.indexOf(fn);
            if (k !== -1) frameCbs.splice(k, 1);
        };
    }

    /* 从后台回到前台时补一次同步，避免隐藏期间的状态变化被漏掉 */
    if (document.addEventListener) {
        document.addEventListener('visibilitychange', function () {
            if (document.hidden) return;
            callAll(frameCbs);
        });
    }

    function elementRect(el) {
        if (!el || !el.getBoundingClientRect) return null;
        var r = el.getBoundingClientRect();
        if (!r || r.width <= 0 || r.height <= 0) return null;
        return r;
    }

    function resolveEl(def) {
        var el = def.el;
        if (typeof el === 'function') { try { el = el(); } catch (e) { el = null; } }
        if (typeof el === 'string') { try { el = document.querySelector(el); } catch (e) { el = null; } }
        return el || null;
    }

    /* 该屏幕坐标是否落在面板内部（true = 面板吃下这次点击，不关闭） */
    function panelHit(def, x, y) {
        if (typeof def.hit === 'function') { try { return !!def.hit(x, y); } catch (e) { return true; } }
        var r = elementRect(resolveEl(def));
        if (!r) return true;                 /* 拿不到位置就不关，宁可不动 */
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }

    function panelIsOpen(def) {
        try { return !!def.isOpen(); } catch (e) { return false; }
    }

    function topOpenPanel() {
        for (var i = panelDefs.length - 1; i >= 0; i--) {
            if (panelIsOpen(panelDefs[i])) return panelDefs[i];
        }
        return null;
    }

    function closePanel(def) {
        if (!def) return false;
        try { def.close(); } catch (e) { }
        for (var i = 0; i < panelHooks.length; i++) {
            try { panelHooks[i](def); } catch (e) { }
        }
        syncCloseBtn();
        return true;
    }

    function closeTopPanel() {
        return closePanel(topOpenPanel());
    }

    function registerPanel(def) {
        if (!def || typeof def.isOpen !== 'function' || typeof def.close !== 'function') return null;
        panelDefs.push(def);
        if (IS_TOUCH) { startPanelWatch(); syncCloseBtn(); }
        return def;
    }

    function onPanelClosed(fn) {
        if (typeof fn === 'function') panelHooks.push(fn);
    }

    function isAnyPanelOpen() {
        return !!topOpenPanel();
    }

    /* ---- 统一关闭按钮 ---- */
    function ensureCloseBtn() {
        if (closeBtn && closeBtn.parentNode) return closeBtn;
        if (!document.body) return null;
        injectCSS();
        closeBtn = mkEl('div', 'ws-close', document.body);
        closeBtn.setAttribute('role', 'button');
        closeBtn.innerHTML = '<span class="ws-close-x">✕</span><span>关闭</span>';
        closeBtn.addEventListener('touchstart', function () {
            closeBtn.classList.add('active');
        }, { passive: true });
        closeBtn.addEventListener('touchcancel', function () {
            closeBtn.classList.remove('active');
        }, { passive: true });
        closeBtn.addEventListener('touchend', function (ev) {
            closeBtn.classList.remove('active');
            if (ev && ev.cancelable) ev.preventDefault();
            closeTopPanel();
        }, { passive: false });
        closeBtn.addEventListener('click', function (ev) {
            ev.preventDefault();
            closeTopPanel();
        });
        return closeBtn;
    }

    /* 候选角是否与任一触屏控件相交（留 6px 呼吸位） */
    function overlapsAny(zones, cx, cy, BW, BH) {
        for (var k = 0; k < zones.length; k++) {
            var z = zones[k];
            if (cx < z.right + 6 && cx + BW > z.left - 6 &&
                cy < z.bottom + 6 && cy + BH > z.top - 6) return true;
        }
        return false;
    }

    function placeCloseBtn(def) {
        var btn = ensureCloseBtn();
        if (!btn) return;
        var pad = 10, x = pad, y = pad, r = null;
        if (def && def.canvas) {
            r = elementRect(document.getElementById('gameCanvas'));
        }
        if (!r) r = elementRect(resolveEl(def));
        if (r) { x = r.left + pad; y = r.top + pad; }
        /* 与摇杆/触屏按钮做重叠规避：面板四角择一，优先不与游戏控件相交的位置 */
        var zones = [];
        var rootEl = document.getElementById('ws-touch-root');
        if (rootEl) {
            var zs = rootEl.querySelectorAll('.ws-joy, .ws-btn, .ws-pill');
            for (var zi = 0; zi < zs.length; zi++) {
                var zr = elementRect(zs[zi]);
                if (zr) zones.push(zr);
            }
        }
        var pick = null;
        if (zones.length && r) {
            var BW = 100, BH = 44;
            var cands = [[r.left + pad, r.top + pad], [r.right - BW - pad, r.top + pad], [r.left + pad, r.bottom - BH - pad], [r.right - BW - pad, r.bottom - BH - pad]];
            for (var ci = 0; ci < cands.length && !pick; ci++) {
                if (!overlapsAny(zones, cands[ci][0], cands[ci][1], BW, BH)) pick = cands[ci];
            }
        }
        if (pick) { x = pick[0]; y = pick[1]; }
        x = Math.max(pad, Math.min(window.innerWidth - 100, x));
        y = Math.max(pad, Math.min(window.innerHeight - 54, y));
        btn.style.left = Math.round(x) + 'px';
        btn.style.top = Math.round(y) + 'px';
    }

    function syncCloseBtn() {
        if (!IS_TOUCH) return;
        var def = topOpenPanel();
        var need = !!def && !def.ownClose && def.hideBtn !== true;
        if (!need) {
            if (closeBtnShown || closeBtnOwner) {
                closeBtnShown = false;
                closeBtnOwner = null;
                if (closeBtn) { closeBtn.classList.remove('show'); closeBtn.classList.remove('active'); }
            }
            return;
        }
        var btn = ensureCloseBtn();
        if (!btn) return;
        /* 脏检查：面板与显隐状态都未变化时不重排，避免每帧读布局、写样式 */
        if (closeBtnShown && closeBtnOwner === def) return;
        closeBtnOwner = def;
        placeCloseBtn(def);
        btn.classList.add('show');
        closeBtnShown = true;
    }

    /* 尺寸变化（旋转 / 软键盘弹出）后关闭按钮需重新避让，下一帧强制重算位置 */
    function invalidateCloseBtnPlacement() {
        closeBtnShown = false;
        syncCloseBtn();
    }

    /* X1 P1：原为 setInterval(syncCloseBtn, 180) 的独立时钟，现挂到统一 rAF
     * 帧链（与主循环同一时间源），后台/空闲时不再唤醒定时器。 */
    function startPanelWatch() {
        if (watchTimer) return;
        watchTimer = 1;
        frameTick(syncCloseBtn);
        if (!window.addEventListener) return;
        window.addEventListener('resize', invalidateCloseBtnPlacement);
        window.addEventListener('orientationchange', invalidateCloseBtnPlacement);
        syncCloseBtn();
    }

    /* ---- 触摸判定：点空白关闭 / 拖动不误关 ---- */
    var tapStart = null;

    /* 起止两点位移是否已超过阈值 */
    function movedFar(t, s) {
        return Math.abs(t.clientX - s.x) > TAP_SLOP || Math.abs(t.clientY - s.y) > TAP_SLOP;
    }

    function bindDismiss() {
        if (!IS_TOUCH) return;
        document.addEventListener('touchstart', function (ev) {
            var t = ev.touches && ev.touches[0];
            tapStart = t ? { x: t.clientX, y: t.clientY, id: t.identifier } : null;
        }, { capture: true, passive: true });

        document.addEventListener('touchmove', function (ev) {
            if (!tapStart) return;
            var t = ev.touches && ev.touches[0];
            if (t && movedFar(t, tapStart)) tapStart = null;
        }, { capture: true, passive: true });

        document.addEventListener('touchcancel', function () { tapStart = null; },
            { capture: true, passive: true });

        document.addEventListener('touchend', function (ev) {
            var s = tapStart;
            tapStart = null;
            if (!s) return;
            var t = ev.changedTouches && ev.changedTouches[0];
            if (!t) return;
            /* 从面板内拖到面板外再松手：位移过大，不算"点空白" */
            if (movedFar(t, s)) return;
            var def = topOpenPanel();
            if (!def || def.dismissOnOutside === false) return;
            if (panelHit(def, t.clientX, t.clientY)) return;
            closePanel(def);
        }, { capture: true, passive: true });
    }

    /* ------------------------------------------------------------------
     * 对外 API
     * ------------------------------------------------------------------ */
    loadLayout();

    window.WSTouch = {
        isTouchDevice: function () { return IS_TOUCH; },
        layout: layout,
        defaults: DEFAULTS,
        setLayout: setLayout,
        resetLayout: resetLayout,
        apply: apply,
        register: register,
        ensureRoot: ensureRoot,
        injectCSS: injectCSS,
        makeBtn: makeBtn,
        makeStick: makeStick,
        makeMenu: makeMenu,
        openLayoutPanel: openLayoutPanel,
        closeLayoutPanel: closeLayoutPanel,
        isLayoutPanelOpen: isLayoutPanelOpen,
        /* 面板关闭引擎：各模块登记 isOpen / close /（el 或 hit）*/
        registerPanel: registerPanel,
        onPanelClosed: onPanelClosed,
        closeTopPanel: closeTopPanel,
        isAnyPanelOpen: isAnyPanelOpen,
        syncCloseBtn: syncCloseBtn,
        /* X1 P1：统一帧同步链——各触屏层把"状态同步"注册到这里，取代各自的
         * setInterval 轮询，与主循环共用同一 rAF 时间源。返回注销函数。 */
        frameTick: frameTick,
        /* 立即触发一次全部帧同步回调（面板开关、失焦恢复等时机使用） */
        requestSync: function () {
            callAll(frameCbs);
        },
        /* 供其它模块上报"弹窗是否打开"，用于淡出触屏 UI */
        panelOpeners: [],
        isBlocked: function (extra) {
            if (extra) return true;
            var arr = window.WSTouch.panelOpeners;
            for (var i = 0; i < arr.length; i++) {
                try { if (arr[i]()) return true; } catch (e) { }
            }
            return isLayoutPanelOpen();
        }
    };

    if (IS_TOUCH) {
        if (document.body) injectCSS();
        else document.addEventListener('DOMContentLoaded', function () { injectCSS(); }, { once: true });
        /* "点面板外空白即退出"的统一触摸判定（桌面端不注册） */
        bindDismiss();
    }
})();