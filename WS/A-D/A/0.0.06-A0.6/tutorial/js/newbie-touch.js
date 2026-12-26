/* =====================================================================
 * newbie-touch.js —— 新手教程（tutorial/newbie.html）触屏操作层
 *
 * 只在触屏设备生效；桌面键鼠下本文件直接 return，页面行为零差异。
 * 复用 公用文件/js/touch-common.js 的统一布局系统（半透明样式、按键大小、
 * 摇杆位置自定义、localStorage 持久化），与主游戏保持一致。
 *
 * 输入一律通过派发 KeyboardEvent 复用 newbie.js 已有 setKey 逻辑，
 * 不再写第二套移动/跳跃/攻击判断，避免双份维护。
 * ===================================================================== */
(function () {
    'use strict';

    var T = window.WSTouch;
    if (!T || typeof T.isTouchDevice !== 'function' || !T.isTouchDevice()) return;

    document.documentElement.classList.add('ws-touch');

    var DIR_DEAD = 0.24;      /* 摇杆水平死区：手抖不触发移动 */
    var controls = [];
    var dir = 0;

    function fire(code, type) {
        document.dispatchEvent(new KeyboardEvent(type, { code: code, bubbles: true, cancelable: true }));
    }

    function tap(code, ms) {
        fire(code, 'keydown');
        setTimeout(function () { fire(code, 'keyup'); }, ms || 70);
    }

    function setDir(next) {
        if (next === dir) return;
        if (dir === -1) fire('KeyA', 'keyup');
        if (dir === 1) fire('KeyD', 'keyup');
        dir = next;
        if (dir === -1) fire('KeyA', 'keydown');
        if (dir === 1) fire('KeyD', 'keydown');
    }

    function isWon() {
        try {
            return !!(window.__newbie && window.__newbie.state && window.__newbie.state.won);
        } catch (e) {
            return false;
        }
    }

    function place(ctrl, visible) {
        if (!ctrl || !ctrl.el) return;
        ctrl.el.style.display = visible ? '' : 'none';
    }

    var lastWin = null;   /* 脏检查：胜利态未变化时不重复写 display */
    function syncVisibility() {
        /* 通关面板出现时隐藏触屏操作层，避免遮挡「下一关 / 重玩」按钮 */
        var hide = isWon();
        if (hide === lastWin) return;
        lastWin = hide;
        for (var i = 0; i < controls.length; i++) place(controls[i], !hide);
        if (hide) setDir(0);
    }

    function build() {
        var stick = T.makeStick({
            radius: 70,
            maxR: 54,
            deadzone: 0.18,
            hint: '移动',
            onMove: function (axis) {
                if (isWon()) { setDir(0); return; }
                var x = axis.x;
                setDir(x > DIR_DEAD ? 1 : (x < -DIR_DEAD ? -1 : 0));
            }
        });
        controls.push(stick);

        controls.push(T.makeBtn({
            id: 'nbJump',
            label: '跳',
            sub: '长按更高',
            size: 86,
            right: 16,
            bottom: 92,
            zIndex: 9000,
            onDown: function () { if (!isWon()) fire('Space', 'keydown'); },
            onUp: function () { fire('Space', 'keyup'); }
        }));

        controls.push(T.makeBtn({
            id: 'nbAtk',
            label: '攻',
            size: 72,
            right: 110,
            bottom: 150,
            zIndex: 9000,
            onDown: function () { if (!isWon()) fire('KeyJ', 'keydown'); },
            onUp: function () { fire('KeyJ', 'keyup'); }
        }));

        controls.push(T.makeBtn({
            id: 'nbRestart',
            label: '重来',
            size: 54,
            right: 18,
            bottom: 194,
            zIndex: 9000,
            onClick: function () { if (!isWon()) tap('KeyR'); }
        }));

        controls.push(T.makeBtn({
            id: 'nbLayout',
            label: '布局',
            pill: true,
            size: 32,
            width: 58,
            left: 12,
            top: 12,
            zIndex: 9000,
            onClick: function () {
                if (typeof T.openLayoutPanel === 'function') T.openLayoutPanel();
            }
        }));

        syncVisibility();
        /* X1 P1：原为 setInterval(syncVisibility, 250) 的独立时钟，现挂到 WSTouch
           统一 rAF 帧链，与主循环共用同一时间源；syncVisibility 内已加胜利态
           脏检查，状态不变时不写 DOM，后台/空闲时不再唤醒定时器。 */
        if (typeof T.frameTick === 'function') T.frameTick(syncVisibility);

        /* 触屏下把底部键位条换成一句触屏说明（原键位条会与摇杆重叠） */
        var keysBar = document.querySelector('.nb-keys');
        if (keysBar) {
            keysBar.innerHTML = '<span>摇杆移动 · 「跳」跳跃（长按更高）· 「攻」近战 · 「重来」重开</span>';
            /* X1 P-13：原对 touch-keys-bar 的类名追加已删除——该元素在触屏下由
               tutorial-touch.css 的 html.ws-touch .nb-keys 直接 display:none，
               全工程没有任何 .touch-keys-bar 样式或查询依赖，属无效第二套类名。 */
        }
    }

    function boot() {
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', boot);
            return;
        }
        build();
    }

    boot();
})();
