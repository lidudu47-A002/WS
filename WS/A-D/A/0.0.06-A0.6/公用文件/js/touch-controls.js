/* =====================================================================
 * touch-controls.js —— 主游戏（Black room / prison 单入口）触屏操作层
 *
 * 只在触屏设备上创建 UI（WSTouch.isTouchDevice()），桌面端一行都不执行，
 * 键鼠玩法与手感完全保持原样。
 *
 * 行为要点：
 *  1) 摇杆：只取水平分量驱动左右移动，带死区；拖出底盘依然有效；
 *  2) 攻击键：独立按钮（不做"单击屏幕攻击"），按下时做方向检测 ——
 *     先看当前朝向近身是否有目标，其次是摇杆方向，最后自动转向最近的敌人，
 *     远程武器同时把虚拟准星对准目标，避免空挥与误触；
 *  3) 跳跃 / 蹲下 / 全部面板快捷键都做成半透明按钮，跳到功能菜单里，避免遮挡；
 *  4) 多点同时操作：每个控件独立处理自己的触点，互不打断；
 *  5) 任一弹窗打开时触屏 UI 自动淡出并禁用，关闭后恢复；
 *  6) 背包（canvas 内绘制）在触屏上通过触摸坐标转发，可正常拖拽物品。
 * ===================================================================== */
(function () {
    'use strict';

    var T = window.WSTouch;
    if (!T || !T.isTouchDevice()) return;

    /* ------------------------------------------------------------------
     * 跨脚本全局状态的安全读取（game-loop.js 等使用 let 全局绑定）
     * ------------------------------------------------------------------ */
    function getPlayer() { try { return player; } catch (e) { return null; } }
    function getEnemies() { try { return enemies; } catch (e) { return null; } }
    function getBoss() { try { return boss; } catch (e) { return null; } }
    function getCameraX() { try { return cameraX || 0; } catch (e) { return 0; } }
    function viewSize() {
        try { return { w: VIEW_W, h: VIEW_H }; } catch (e) { return { w: 800, h: 400 }; }
    }

    var STICK_DEAD = 0.22;      // 水平方向触发阈值（摇杆内部已做 0.18 死区）
    var NEAR_REACH = 96;         // "当前朝向已经有目标"的判定距离
    var AUTO_RANGE = 280;        // 自动转身搜索最近敌人的范围

    var root = null, stick = null, menu = null, menuBtn = null;
    var dir = 0;
    var attackHeld = false;
    var lastBlocked = false;
    var statusTimer = 0;

    /* ------------------------------------------------------------------
     * 事件派发：复用既有键盘路径，避免重写一套移动/跳跃逻辑
     * ------------------------------------------------------------------ */
    function press(code, type) {
        try {
            window.dispatchEvent(new KeyboardEvent(type, { code: code, bubbles: true, cancelable: true }));
        } catch (e) { }
    }
    function tapKey(code) {
        press(code, 'keydown');
        setTimeout(function () { press(code, 'keyup'); }, 60);
    }

    function setDir(next) {
        next = next || 0;
        if (next === dir) return;
        if (dir === -1) press('KeyA', 'keyup');
        if (dir === 1) press('KeyD', 'keyup');
        dir = next;
        if (dir === -1) press('KeyA', 'keydown');
        if (dir === 1) press('KeyD', 'keydown');
    }

    function releaseAll() {
        setDir(0);
        try { shiftDown = false; } catch (e) { }
        try { jumpHeld = false; jumpUsed = false; } catch (e) { }
        try { if (compoundBowCharging) { compoundBowCharging = false; compoundBowHitEnemy = null; } } catch (e) { }
        attackHeld = false;
        if (stick) stick.reset();
    }

    /* ------------------------------------------------------------------
     * 弹窗状态：任一浮层打开时淡出触屏 UI
     * ------------------------------------------------------------------ */
    function blocked() {
        if (window.gachaPanelOpen || window.petPanelOpen || window.gamePanelOpen ||
            window.shopPanelOpen || window.codeEditorOpen) return true;
        try {
            if (characterPanelOpen || talentOpen || achievementOpen || gameOver) return true;
        } catch (e) { }
        if (typeof window.isCommandActive === 'function' && window.isCommandActive()) return true;
        if (menu && menu.isOpen()) return true;
        if (T.isLayoutPanelOpen()) return true;
        return false;
    }

    function syncDim() {
        var b = blocked();
        if (b === lastBlocked) return;
        lastBlocked = b;
        if (root) root.classList.toggle('ws-dim', b);
        if (b) releaseAll();
    }

    /* ------------------------------------------------------------------
     * 攻击方向检测
     * ------------------------------------------------------------------ */
    function enemyList() {
        var out = [];
        var arr = getEnemies();
        if (arr && arr.length) {
            for (var i = 0; i < arr.length; i++) {
                var e = arr[i];
                if (e && e.hp > 0 && !e.dead) out.push(e);
            }
        }
        var b = getBoss();
        if (b && b.hp > 0 && !b.dead) out.push(b);
        return out;
    }

    function centerOf(o) { return o.x + (o.w || 0) / 2; }

    /* 返回 { facing, target } */
    function pickFacing(p) {
        var cx = centerOf(p);
        var stickDir = stick && stick.axis.x > STICK_DEAD ? 1 : (stick && stick.axis.x < -STICK_DEAD ? -1 : 0);
        var pref = stickDir || (p.facing || 1);
        var list = enemyList();
        if (!list.length) return { facing: pref, target: null };

        /* 在指定方向上取最近目标 */
        function nearestInDir(dirSign, range) {
            var best = null, bd = Infinity;
            for (var i = 0; i < list.length; i++) {
                var dx = (centerOf(list[i]) - cx) * dirSign;
                if (dx < -10) continue;                  // 目标在反方向
                if (Math.abs(dx) > range) continue;
                if (Math.abs(dx) < bd) { bd = Math.abs(dx); best = list[i]; }
            }
            return best;
        }

        /* ① 当前朝向（或摇杆方向）近身已有目标 → 就用它 */
        var near = nearestInDir(pref, NEAR_REACH);
        if (near) return { facing: pref, target: near };

        /* ② 摇杆有方向时，沿摇杆方向找 */
        if (stickDir) {
            var inStick = nearestInDir(stickDir, AUTO_RANGE);
            return { facing: stickDir, target: inStick || null };
        }

        /* ③ 自动转向最近敌人（不分方向） */
        var best = null, bd = Infinity;
        for (var j = 0; j < list.length; j++) {
            var d = Math.abs(centerOf(list[j]) - cx);
            if (d < bd) { bd = d; best = list[j]; }
        }
        if (best && bd <= AUTO_RANGE) {
            return { facing: centerOf(best) >= cx ? 1 : -1, target: best };
        }
        return { facing: pref, target: null };
    }

    function aimAt(target, p, facing) {
        var cam = getCameraX();
        var vs = viewSize();
        var sx, sy;
        if (target) {
            sx = centerOf(target) - cam;
            sy = target.y + (target.h || 0) / 2;
        } else {
            sx = centerOf(p) - cam + facing * 260;
            sy = p.y + (p.h || 0) / 2;
        }
        sx = Math.max(0, Math.min(vs.w, sx));
        sy = Math.max(0, Math.min(vs.h, sy));
        try { mouseScreenX = sx; mouseScreenY = sy; } catch (e) { }
    }

    function isCompoundBow() {
        try { return !!(currentWeapon && currentWeapon.isCompound); } catch (e) { return false; }
    }

    function doFacingAttack() {
        var p = getPlayer();
        if (!p) return;
        if (typeof performWeaponAttack !== 'function') return;
        try { if (p.attacking) return; } catch (e) { }
        var pick = pickFacing(p);
        if (pick.facing && p.facing !== pick.facing) p.facing = pick.facing;
        aimAt(pick.target, p, pick.facing || 1);
        try { performWeaponAttack(); } catch (e) { }
    }

    /* ------------------------------------------------------------------
     * UI
     * ------------------------------------------------------------------ */
    function buildAttackButton() {
        T.makeBtn({
            id: 'atk',
            label: '攻',
            sub: '击',
            size: 92,
            right: 20,
            bottom: 96,
            zIndex: 9100,
            onDown: function () {
                if (blocked()) return;
                if (statusAndGameEnded()) return;
                /* 复合弓：按住蓄力，松手发射（与桌面左键一致） */
                if (isCompoundBow()) {
                    try {
                        compoundBowCharging = true;
                        compoundBowHitEnemy = null;
                        if (typeof updateCompoundBowAim === 'function') updateCompoundBowAim();
                    } catch (e) { }
                    attackHeld = true;
                    return;
                }
                attackHeld = true;
                doFacingAttack();
            },
            onUp: function () {
                if (!attackHeld) return;
                attackHeld = false;
                if (isCompoundBow()) {
                    try {
                        if (typeof compoundBowCharging !== 'undefined' && compoundBowCharging) {
                            if (typeof fireCompoundBow === 'function') fireCompoundBow();
                        }
                    } catch (e) { }
                }
            }
        });
    }

    function statusAndGameEnded() {
        try { if (gameOver) return true; } catch (e) { }
        return false;
    }

    function buildActionButtons() {
        T.makeBtn({
            id: 'jump',
            label: '跳',
            sub: '跃',
            size: 76,
            right: 124,
            bottom: 116,
            zIndex: 9100,
            onDown: function () {
                if (blocked() || statusAndGameEnded()) return;
                press('Space', 'keydown');
            },
            onUp: function () {
                press('Space', 'keyup');
            }
        });

        T.makeBtn({
            id: 'duck',
            label: '蹲',
            size: 54,
            right: 28,
            bottom: 200,
            zIndex: 9100,
            onDown: function () {
                if (blocked() || statusAndGameEnded()) return;
                press('ShiftLeft', 'keydown');
            },
            onUp: function () {
                press('ShiftLeft', 'keyup');
            }
        });

        T.makeBtn({
            id: 'bag',
            label: '背包',
            sub: 'E',
            size: 58,
            right: 104,
            bottom: 206,
            zIndex: 9100,
            onClick: function () {
                if (statusAndGameEnded()) return;
                tapKey('KeyE');
            }
        });
    }

    function buildTopBar() {
        menuBtn = T.makeBtn({
            id: 'menuBtn',
            label: '菜单',
            pill: true,
            size: 34,
            width: 62,
            right: 10,
            top: 10,
            zIndex: 9150,
            onClick: function () {
                if (menu) menu.toggle();
            }
        });

        T.makeBtn({
            id: 'gearBtn',
            label: '设置',
            pill: true,
            size: 34,
            width: 62,
            right: 78,
            top: 10,
            zIndex: 9150,
            onClick: function () {
                if (menu) menu.close();
                T.openLayoutPanel();
            }
        });
    }

    function buildMenu() {
        function item(label, sub, fn, closeAfter) {
            return {
                label: label,
                sub: sub,
                onClick: function () {
                    if (statusAndGameEnded() && !(sub === 'S' || sub === 'L')) { if (closeAfter !== false) closeMenu(); return; }
                    try { fn(); } catch (e) { }
                    if (closeAfter !== false) closeMenu();
                }
            };
        }
        function closeMenu() { if (menu) menu.close(); }

        menu = T.makeMenu({
            id: 'wsMenu',
            title: '快捷操作（触屏）',
            items: [
                item('角色', 'P', function () { tapKey('KeyP'); }),
                item('经验(基础)', 'Q', function () { if (typeof useExpItem === 'function') useExpItem('basic'); }),
                item('经验(中等)', 'R', function () { if (typeof useExpItem === 'function') useExpItem('mid'); }),
                item('商店', 'H', function () { tapKey('KeyH'); }),
                item('抽卡', 'R', function () { tapKey('KeyR'); }),
                item('宠物', 'V', function () { tapKey('KeyV'); }),
                item('天赋', 'Z', function () { tapKey('KeyZ'); }),
                item('成就', 'X', function () { tapKey('KeyX'); }),
                item('状态', 'F', function () {
                    /* 桌面端是"按住 F 显示"，触屏改为点一下显示 2 秒 */
                    if (typeof showStatusPanel === 'function') showStatusPanel();
                    if (statusTimer) clearTimeout(statusTimer);
                    statusTimer = setTimeout(function () {
                        if (typeof hideStatusPanel === 'function') hideStatusPanel();
                    }, 2000);
                }, false),
                item('指令台', 'T', function () { tapKey('KeyT'); }),
                item('存档', 'S', function () { tapKey('KeyS'); }),
                item('读档', 'L', function () { tapKey('KeyL'); }),
                item('药水1', '1', function () { tapKey('Digit1'); }),
                item('药水2', '2', function () { tapKey('Digit2'); }),
                item('药水3', '3', function () { tapKey('Digit3'); }),
                item('药水4', '4', function () { tapKey('Digit4'); }),
                item('药水5', '5', function () { tapKey('Digit5'); }),
                item('收起', '×', function () { }, false)
            ]
        });
    }

    /* ------------------------------------------------------------------
     * 摇杆 → 左右移动
     * ------------------------------------------------------------------ */
    function buildStick() {
        stick = T.makeStick({
            radius: 68,
            maxR: 50,
            deadzone: 0.18,
            hint: '移动',
            onMove: function (axis) {
                if (blocked() || statusAndGameEnded()) { setDir(0); return; }
                var next = axis.x > STICK_DEAD ? 1 : (axis.x < -STICK_DEAD ? -1 : 0);
                setDir(next);
            }
        });
    }

    /* ------------------------------------------------------------------
     * 背包（canvas 内绘制）触摸转发
     * ------------------------------------------------------------------ */
    function bindCanvasBridge() {
        var cv = document.getElementById('gameCanvas');
        if (!cv) return;

        function toScreen(touch) {
            var r = cv.getBoundingClientRect();
            /* 优化 4.1：画布位图尺寸已按 dpr 放大（cv.width = 800*dpr），
               cv.width 不再等于逻辑宽度。坐标换算必须仍以 CSS 显示尺寸
               （r.width / r.height）为基准，映射回 800×400 逻辑坐标系，
               否则触摸落点会整体偏移 dpr 倍，背包/面板点不中。 */
            var vw = (typeof VIEW_W === 'number') ? VIEW_W : 800;
            var vh = (typeof VIEW_H === 'number') ? VIEW_H : 400;
            var sx = (touch.clientX - r.left) * (vw / (r.width || vw));
            var sy = (touch.clientY - r.top) * (vh / (r.height || vh));
            return {
                x: Math.max(0, Math.min(vw, sx)),
                y: Math.max(0, Math.min(vh, sy))
            };
        }

        cv.addEventListener('touchstart', function (ev) {
            var t = ev.changedTouches && ev.changedTouches[0];
            /* 触屏设备上一律阻止默认行为：既避免页面缩放/滚动，也阻止浏览器
               补发合成鼠标事件（mousedown 会触发攻击，等于"单击屏幕攻击"）。 */
            ev.preventDefault();
            if (!window.gamePanelOpen || !t) return;
            var p = toScreen(t);
            try { mouseScreenX = p.x; mouseScreenY = p.y; } catch (e) { }
            if (typeof invMouseDown === 'function') invMouseDown(p.x, p.y);
        }, { passive: false });

        cv.addEventListener('touchmove', function (ev) {
            if (!window.gamePanelOpen) return;
            var t = ev.changedTouches && ev.changedTouches[0];
            if (!t) return;
            ev.preventDefault();
            var p = toScreen(t);
            try { mouseScreenX = p.x; mouseScreenY = p.y; } catch (e) { }
        }, { passive: false });

        cv.addEventListener('touchend', function (ev) {
            if (!window.gamePanelOpen) return;
            ev.preventDefault();
            if (typeof invMouseUp === 'function') invMouseUp();
        }, { passive: false });
    }

    /* ------------------------------------------------------------------
     * 竖屏提示（不阻塞操作）
     * ------------------------------------------------------------------ */
    function portraitTip() {
        if (window.innerHeight <= window.innerWidth) return;
        var el = document.createElement('div');
        el.textContent = '横屏体验更佳（可继续在当前方向操作）';
        el.style.cssText = [
            'position:fixed', 'left:50%', 'top:calc(58px + env(safe-area-inset-top,0px))',
            'transform:translateX(-50%)', 'z-index:9600', 'padding:7px 14px',
            'border-radius:999px', 'background:rgba(8,14,24,.82)',
            'border:1px solid rgba(150,190,255,.3)', 'color:rgba(215,232,255,.9)',
            'font:500 12px/1.2 system-ui,-apple-system,"Microsoft YaHei",sans-serif',
            'pointer-events:none', 'transition:opacity .5s ease', 'opacity:1'
        ].join(';');
        document.body.appendChild(el);
        setTimeout(function () {
            el.style.opacity = '0';
            setTimeout(function () {
                if (el.parentNode) el.parentNode.removeChild(el);
            }, 600);
        }, 3200);
    }

    /* ------------------------------------------------------------------
     * 启动
     * ------------------------------------------------------------------ */
    /* ------------------------------------------------------------------
     * 面板登记：统一"点空白即退出"，无关闭入口的面板补半透明"✕ 关闭"
     * --------------------------------------------------------------
     * 登记顺序即层级优先级（后登记的先关）。仅触屏执行，桌面端不登记，
     * 原有键鼠关闭路径（P/H/E/T/Z/X/R/V/F/Esc）完全不变。
     * ------------------------------------------------------------------ */
    function registerPanels() {
        if (!T || typeof T.registerPanel !== 'function') return;

        function shopEl() {
            var sp = null;
            try { sp = shopPanel; } catch (e) { }
            if (!sp) return null;
            return sp.querySelector('.shop-content') || sp;
        }
        /* 画布内绘制的面板：屏幕坐标换算画布坐标后判断是否点在面板矩形内 */
        function inCanvasRect(rectFn) {
            return function (x, y) {
                var c = document.getElementById('gameCanvas');
                if (!c) return true;
                var r = c.getBoundingClientRect();
                if (!r || !r.width || !r.height) return true;
                /* 优化 4.1：同样以 CSS 显示尺寸为基准换算到 800×400 逻辑坐标，
                   c.width / c.height 已按 dpr 放大，不能再参与换算。 */
                var vw = (typeof VIEW_W === 'number') ? VIEW_W : 800;
                var vh = (typeof VIEW_H === 'number') ? VIEW_H : 400;
                var ux = (x - r.left) * (vw / r.width);
                var uy = (y - r.top) * (vh / r.height);
                var b = rectFn(vw, vh);
                return ux >= b.x && ux <= b.x + b.w && uy >= b.y && uy <= b.y + b.h;
            };
        }
        function readVar(name) {
            try { return eval(name); } catch (e) { return undefined; }
        }

        /* 任一面板关闭后的统一善后：释放按键、清掉遮罩、恢复触屏按钮 */
        T.onPanelClosed(function () {
            if (statusTimer) { clearTimeout(statusTimer); statusTimer = 0; }
            releaseAll();
            lastBlocked = null;      /* 强制下一轮 syncDim 重新计算并撤掉 ws-dim */
            syncDim();
            setTimeout(syncDim, 60);
        });

        /* 1) 状态面板（F）：桌面按住显示，触屏点开 2 秒，也支持点空白关闭 */
        T.registerPanel({
            name: 'status',
            isOpen: function () { return !!window.panelVisible; },
            close: function () {
                if (statusTimer) { clearTimeout(statusTimer); statusTimer = 0; }
                if (typeof hideStatusPanel === 'function') hideStatusPanel();
                try { window.panelVisible = false; } catch (e) { }
            },
            el: '#statusPanel'
        });

        /* 2) 商店（H）：自身有"关闭商店"按钮，外加点空白关闭 */
        T.registerPanel({
            name: 'shop',
            ownClose: true,
            isOpen: function () { return !!window.shopPanelOpen; },
            close: function () {
                var sp = null;
                try { sp = shopPanel; } catch (e) { }
                if (sp) sp.style.display = 'none';
                window.shopPanelOpen = false;
            },
            el: shopEl
        });

        /* 3) 指令台（T）：整屏遮罩 + 居中输入框，点框外即关，触屏补统一关闭按钮 */
        T.registerPanel({
            name: 'command',
            isOpen: function () { return typeof window.isCommandActive === 'function' && window.isCommandActive(); },
            close: function () {
                if (typeof window.closeCommandUI === 'function') window.closeCommandUI();
                window.commandInputActive = false;
            },
            el: '#wsCommandBox'
        });

        /* 3b) 控制台 / 代码编辑器：自带"✖ 关闭"，点空白同样关闭 */
        T.registerPanel({
            name: 'consoleEditor',
            ownClose: true,
            isOpen: function () { return !!window.codeEditorOpen; },
            close: function () {
                if (typeof window.closeCodeEditor === 'function') window.closeCodeEditor();
                var p = document.getElementById('pythonCodeEditor');
                if (p) { p.classList.remove('active'); p.style.display = 'none'; }
                window.codeEditorOpen = false;
            },
            el: function () {
                var p = document.getElementById('pythonCodeEditor');
                return p ? (p.querySelector('.editor-container') || p) : null;
            }
        });

        /* 4) 宠物（V）：自带 ✖，点空白关闭 */
        T.registerPanel({
            name: 'pet',
            ownClose: true,
            isOpen: function () { return !!window.petPanelOpen; },
            close: function () {
                if (typeof window.closePetPanel === 'function') window.closePetPanel();
                else window.petPanelOpen = false;
            },
            el: '#petPanel'
        });

        /* 5) 抽卡（R）：自带 ✖，点空白关闭 */
        T.registerPanel({
            name: 'gacha',
            ownClose: true,
            isOpen: function () { return !!window.gachaPanelOpen; },
            close: function () {
                if (typeof window.closeGachaPanel === 'function') window.closeGachaPanel();
                else window.gachaPanelOpen = false;
            },
            el: '#gachaPanel'
        });

        /* 6) 背包（E）：canvas 内绘制，没有关闭按钮 → 补"✕ 关闭" */
        T.registerPanel({
            name: 'inventory',
            canvas: true,
            isOpen: function () { return !!window.gamePanelOpen; },
            close: function () {
                try { if (typeof window.invCancelDrag === 'function') window.invCancelDrag(); } catch (e) { }
                try { if (typeof window.invMouseUp === 'function') window.invMouseUp(); } catch (e) { }
                if (typeof window.closeGamePanel === 'function') window.closeGamePanel();
                window.gamePanelOpen = false;
            },
            hit: inCanvasRect(function (W, H) {
                var w = 9 * 50;                       /* 主背包 3 行 × 9 列，每格 50 */
                return { x: (W - w) / 2 - 12, y: 0, w: w + 24, h: H };
            })
        });

        /* 7) 角色（P）：canvas 内绘制 400×320 居中 */
        T.registerPanel({
            name: 'character',
            canvas: true,
            isOpen: function () { return !!readVar('characterPanelOpen'); },
            close: function () {
                if (typeof window.toggleCharacterPanel === 'function') window.toggleCharacterPanel();
                else { try { characterPanelOpen = false; } catch (e) { } }
            },
            hit: inCanvasRect(function (W, H) {
                return { x: (W - 400) / 2, y: (H - 320) / 2, w: 400, h: 320 };
            })
        });

        /* 8) 天赋（Z）：canvas 全屏绘制、只有"按 Z 关闭"文字 → 补"✕ 关闭" */
        T.registerPanel({
            name: 'talent',
            canvas: true,
            isOpen: function () { return !!readVar('talentOpen'); },
            close: function () { try { talentOpen = false; } catch (e) { } },
            hit: inCanvasRect(function (W, H) { return { x: 0, y: 0, w: W, h: H }; })
        });

        /* 9) 成就（X）：同上 */
        T.registerPanel({
            name: 'achievement',
            canvas: true,
            isOpen: function () { return !!readVar('achievementOpen'); },
            close: function () { try { achievementOpen = false; } catch (e) { } },
            hit: inCanvasRect(function (W, H) { return { x: 0, y: 0, w: W, h: H }; })
        });
    }

    function boot() {
        root = T.ensureRoot();
        if (!root) return;

        buildStick();
        buildAttackButton();
        buildActionButtons();
        buildTopBar();
        buildMenu();
        bindCanvasBridge();
        portraitTip();
        registerPanels();

        /* X1 P1：原为 setInterval(syncDim, 160) 的独立时钟，现挂到 WSTouch 统一
           rAF 帧链，与主循环共用同一时间源；syncDim 内部已有 lastBlocked 脏检查，
           状态未变化时不写 DOM，后台/空闲时不再唤醒定时器。 */
        if (typeof T.frameTick === 'function') T.frameTick(syncDim);
        else syncDim();

        /* 布局尺寸变化（旋转屏幕）后重排 */
        window.addEventListener('resize', function () { T.apply(); });
        window.addEventListener('orientationchange', function () { setTimeout(function () { T.apply(); }, 260); });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
})();
