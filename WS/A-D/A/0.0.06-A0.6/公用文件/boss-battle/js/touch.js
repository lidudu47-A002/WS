// ============================================================
//  touch.js — BOSS 战移动端触屏操作层（v0.0.06-A0.6）
//
//  改造说明：
//   1) 外观、缩放、摇杆位置统一交给 ../../js/touch-common.js（window.WSTouch），
//      与主游戏共用同一套半透明样式与"自定义布局"设置（localStorage 持久化）；
//   2) 摇杆位置 / 按键大小 / 透明度在设置面板里可调，即时生效并跨页面复用；
//   3) 桌面浏览器（无触摸的 PC）不创建任何 UI，品牌键鼠行为完全不变；
//   4) 多点触控天然支持：摇杆与按钮各自持有独立触点，互不打断，
//      摇杆按下后拖出底盘区域仍有效（move 监听挂在 document 上）。
// ============================================================

const IS_TOUCH_DEVICE = (function () {
    try {
        if (window.WSTouch && typeof WSTouch.isTouchDevice === 'function') {
            return WSTouch.isTouchDevice();
        }
        const ua = navigator.userAgent || '';
        const mobileUA = /Android|iPhone|iPod|iPad|Windows Phone|HarmonyOS|Mobile/i.test(ua);
        const iPadOS = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
        const hasTouch = (navigator.maxTouchPoints || 0) > 0 || ('ontouchstart' in window);
        const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        return (mobileUA || iPadOS) && (hasTouch || coarse);
    } catch (e) {
        return false;
    }
})();

const Touch = (function () {
    const axis = { x: 0, y: 0 };      // 屏幕方向：x 右为正，y 下为正（归一化 -1..1）
    const buttons = [];
    let stick = null;
    let rootRef = null;

    function inFight() {
        return typeof gameState !== 'undefined' && gameState === 'fight';
    }

    function setMouseDown(v) {
        if (typeof mouse !== 'undefined') mouse.down = v;
    }

    function hasT() {
        return !!(window.WSTouch && typeof WSTouch.makeBtn === 'function');
    }

    /* 摇杆：只输出归一化 axis，业务层自行取分量；
       这里把 axis 值镜像到本模块的 axis 对象，保持 battle.js 调用方式不变 */
    function buildStick() {
        if (!hasT()) return;
        stick = WSTouch.makeStick({
            radius: 68,
            maxR: 52,
            deadzone: 0.02,
            hint: '移动',
            onMove: function (a) {
                axis.x = a.x;
                axis.y = a.y;
            }
        });
    }

    function addBtn(opts) {
        if (!hasT()) return null;
        const b = WSTouch.makeBtn(opts);
        if (b) buttons.push(b);
        return b;
    }

    function buildButtons() {
        // 射击（按住连发）
        addBtn({
            id: 'shoot', label: '射击', size: 92,
            right: 16, bottom: 96,
            onDown: function () { if (!inFight()) return; setMouseDown(true); },
            onUp: function () { setMouseDown(false); }
        });

        // 近战
        addBtn({
            id: 'melee', label: '近战', size: 68,
            right: 120, bottom: 104,
            onDown: function () { if (!inFight()) return; if (typeof Combat !== 'undefined') Combat.melee(); }
        });

        // 冲刺
        addBtn({
            id: 'dash', label: '冲刺', size: 68,
            right: 34, bottom: 200,
            onDown: function () { if (!inFight()) return; if (typeof Combat !== 'undefined') Combat.dash(); }
        });

        // 药水
        addBtn({
            id: 'potion', label: '药水', size: 62,
            right: 122, bottom: 186,
            onDown: function () { if (!inFight()) return; if (typeof Combat !== 'undefined') Combat.potion(); }
        });

        // 布局（触屏自定义：摇杆位置 / 按键大小 / 透明度）
        addBtn({
            id: 'layout', label: '布局', size: 40, width: 78, pill: true,
            left: 14, bottom: 246,
            onDown: function () {
                if (window.WSTouch && WSTouch.openLayoutPanel) WSTouch.openLayoutPanel();
            }
        });

        // 设置（复用桌面端同一面板：帧率 / 音乐）
        addBtn({
            id: 'settings', label: '设置', size: 40, width: 78, pill: true,
            left: 14, bottom: 292,
            onDown: function () {
                if (typeof WSSettings !== 'undefined' && WSSettings.openSettingsPanel) {
                    WSSettings.openSettingsPanel();
                }
            }
        });
    }

    /* 非战斗状态（结算 / 开场）隐藏操作按钮，避免压住结算文字与结算按钮 */
    let lastFightShow = null;      // 脏检查：战斗态未变化时不重复写 display
    function syncFightVisibility() {
        const show = inFight();
        if (show === lastFightShow) return;
        lastFightShow = show;
        for (let i = 0; i < buttons.length; i++) {
            const id = buttons[i].el && buttons[i].el.dataset ? buttons[i].el.dataset.wsId : '';
            /* 布局/设置按钮常驻，方便任何时候调整 */
            if (id === 'layout' || id === 'settings') continue;
            buttons[i].setVisible(show);
        }
    }

    function registerPanels() {
        if (!hasT() || typeof WSTouch.registerPanel !== 'function') return;
        // 设置面板：自带 ✖ 关闭，同时支持"点面板外空白即退出"
        WSTouch.registerPanel({
            name: 'bossSettings',
            ownClose: true,
            isOpen: function() {
                const p = document.getElementById('globalSettingsPanel');
                return !!p && p.style.display === 'block';
            },
            close: function() {
                const p = document.getElementById('globalSettingsPanel');
                if (p) p.style.display = 'none';
            },
            el: '#globalSettingsPanel'
        });
        // 面板关闭后松开射击键，避免退出弹窗后卡住按住状态
        WSTouch.onPanelClosed(function() { setMouseDown(false); });
    }
    function createUI() {
        if (!IS_TOUCH_DEVICE) return;
        if (!hasT()) return;
        if (rootRef) return;
        rootRef = WSTouch.ensureRoot ? WSTouch.ensureRoot() : document.body;
        if (!rootRef) return;
        buildStick();
        buildButtons();
        registerPanels();
        /* X1 P-13：原对 touch-device 的类名追加已删除——
           本目录样式（boss-battle/style.css）与公用样式一律以 html.ws-touch 为钩子，
           全工程无 body.touch-device 规则，该类名从未生效。 */
        syncFightVisibility();
        /* X1 P1：原为 setInterval(syncFightVisibility, 300) 的独立时钟，现挂到
           WSTouch 统一 rAF 帧链，与主循环共用同一时间源；内部已加战斗态脏检查，
           状态不变时不写 DOM，后台/空闲时不再唤醒定时器。 */
        if (WSTouch && typeof WSTouch.frameTick === 'function') WSTouch.frameTick(syncFightVisibility);
    }

    return {
        isTouch: function () { return IS_TOUCH_DEVICE; },
        axis: axis,
        // 触屏设备上默认自动瞄准（无鼠标指针）
        autoAim: function () { return IS_TOUCH_DEVICE; },
        hasMove: function () {
            return Math.abs(axis.x) > 0.16 || Math.abs(axis.y) > 0.16;
        },
        init: createUI
    };
})();

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', Touch.init);
} else {
    Touch.init();
}
