/* =====================================================================
 * tutorial-touch.js —— 教程页（tutorial/index.html）触屏适配
 *
 * 设计原则：
 *   1) 仅在触屏设备执行（WSTouch.isTouchDevice 为真），桌面键鼠页面零差异；
 *   2) 不修改 tutorial.js 的任何逻辑，只在其渲染结果之上做"触屏增强"：
 *      - 把每步的键位提示（keycap）翻译为触屏按钮说法，追加一行映射说明；
 *      - 左右滑动切换"上一步 / 下一步"，轻点仍在按钮上完成；
 *      - 提示行（hint-line）文案换成触屏措辞。
 *   3) keycap 由 tutorial.js 每次 renderStep 重建，故用 MutationObserver 跟踪重绘。
 * ===================================================================== */
(function () {
    'use strict';

    var T = window.WSTouch;
    if (!T || typeof T.isTouchDevice !== 'function' || !T.isTouchDevice()) return;

    document.documentElement.classList.add('ws-touch');

    /* 键位 → 触屏操作 映射（与 公用文件/js/touch-controls.js 的按钮/菜单文案保持一致） */
    var KEY_MAP = {
        'A': '摇杆左推',
        '←': '摇杆左推',
        'D': '摇杆右推',
        '→': '摇杆右推',
        'Space': '「跳」键',
        '↑': '「跳」键',
        'Shift': '「蹲」键',
        '↓': '「蹲」键',
        '鼠标左键': '「攻」键',
        '左键': '「攻」键',
        'J': '「攻」键',
        'E': '「背包」键',
        'P': '菜单 → 角色',
        'H': '菜单 → 商店',
        'R': '菜单 → 抽卡',
        'V': '菜单 → 宠物',
        'Z': '菜单 → 天赋',
        'X': '菜单 → 成就',
        'F': '菜单 → 状态',
        'T': '菜单 → 指令台',
        'S': '菜单 → 存档',
        'L': '菜单 → 读档',
        'Q': '菜单 → 药水',
        '1-9': '菜单 → 药水 1~5',
        'Tab': '菜单 → 指令台补全（触屏简化）',
        'Enter': '轻点「下一步」',
        'Esc': '右上角「跳过」',
        'Alt+1~4': '触屏暂不支持卸装，需键鼠'
    };

    function tipOf(raw) {
        if (KEY_MAP[raw]) return KEY_MAP[raw];
        if (/^[0-9]$/.test(raw)) return '菜单 → 药水 ' + raw;
        return '触屏按钮';
    }

    function esc(s) {
        return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    /* ---------- 键位提示 → 触屏映射说明 ---------- */
    function renderKeyMap() {
        var row = document.getElementById('keyRow');
        if (!row) return;
        var caps = row.querySelectorAll('.keycap');
        var host = document.getElementById('touchKeyMap');

        if (!caps.length) {
            if (host) host.parentNode.removeChild(host);
            return;
        }
        if (!host) {
            host = document.createElement('div');
            host.id = 'touchKeyMap';
            host.className = 'touch-key-map';
            if (row.parentNode) row.parentNode.insertBefore(host, row.nextSibling);
        }

        var html = '';
        var seen = {};
        for (var i = 0; i < caps.length; i++) {
            var raw = (caps[i].textContent || '').trim();
            if (!raw || seen[raw]) continue;
            seen[raw] = 1;
            html += '<span class="tk-pair"><b>' + esc(raw) + '</b><em>' + esc(tipOf(raw)) + '</em></span>';
            /* X1 P-13：原对 touch-keycap 的类名追加已删除——
               键位胶囊的触屏样式统一由 tutorial-touch.css 的 html.ws-touch .keycap 承担，
               全工程无 .touch-keycap 规则，第二套类名只增噪声。 */
        }
        host.innerHTML = html;

        /* 轻点 keycap：给出该键的触屏说法（避免用户对着键盘符号发呆） */
        if (!row.dataset.wsTapBound) {
            row.dataset.wsTapBound = '1';
            row.addEventListener('touchstart', function (ev) {
                var el = ev.target;
                while (el && el !== row && !el.classList.contains('keycap')) el = el.parentNode;
                if (!el || el === row) return;
                var raw = (el.textContent || '').trim();
                el.classList.add('tk-hit');
                setTimeout(function () { el.classList.remove('tk-hit'); }, 260);
                if (typeof window.showToast === 'function') window.showToast(raw + ' → ' + tipOf(raw));
            }, { passive: true });
        }
    }

    /* ---------- 提示行文案 ---------- */
    function patchHint() {
        var hint = document.querySelector('.hint-line');
        if (hint) {
            hint.textContent = '左右滑动切换上一步 / 下一步 · 轻点「下一步」继续 · 右上角可跳过';
            hint.classList.add('touch-hint');
        }
    }

    /* ---------- 左右滑动切换 ---------- */
    function bindSwipe() {
        var zone = document.querySelector('.tutorial-main') || document.body;
        if (!zone || zone.dataset.wsSwipe === '1') return;
        zone.dataset.wsSwipe = '1';

        var sx = 0, sy = 0, st = 0, tracking = false;

        zone.addEventListener('touchstart', function (ev) {
            if (ev.touches.length !== 1) { tracking = false; return; }
            var t = ev.touches[0];
            sx = t.clientX; sy = t.clientY; st = Date.now(); tracking = true;
        }, { passive: true });

        zone.addEventListener('touchend', function (ev) {
            if (!tracking) return;
            tracking = false;
            var t = ev.changedTouches && ev.changedTouches[0];
            if (!t) return;
            var dx = t.clientX - sx;
            var dy = t.clientY - sy;
            if (Date.now() - st > 900) return;
            if (Math.abs(dx) < 55) return;
            if (Math.abs(dy) > Math.abs(dx) * 0.9) return;
            var btn = dx < 0 ? document.getElementById('nextBtn') : document.getElementById('prevBtn');
            if (btn) btn.click();
        }, { passive: true });

        zone.addEventListener('touchcancel', function () { tracking = false; }, { passive: true });
    }

    /* ---------- 观察 keycap 重绘，保持映射同步 ---------- */
    function watch() {
        var row = document.getElementById('keyRow');
        if (!row) return false;
        if (typeof MutationObserver === 'function' && row.dataset.wsObserved !== '1') {
            row.dataset.wsObserved = '1';
            var mo = new MutationObserver(function () { renderKeyMap(); });
            mo.observe(row, { childList: true, subtree: true, characterData: true });
        }
        return true;
    }

    var pendingObserver = null;

    /* X1 P1：原为 setInterval 短轮询（每 200ms 最多 25 次）等待 #keyRow 出现，
     * 现改为事件驱动——DOM 就绪事件 + MutationObserver，目标出现即接管并断开
     * 观察，全程不创建任何定时器，也就不会在空闲时唤醒。 */
    function waitForKeyRow() {
        if (watch()) return;
        function attach() {
            if (watch()) return;
            if (typeof MutationObserver !== 'function') {
                /* 无 MutationObserver 的极端环境：只在 DOM 就绪事件上补一次 */
                document.addEventListener('DOMContentLoaded', function () {
                    patchHint(); renderKeyMap(); watch();
                }, { once: true });
                window.addEventListener('load', function () {
                    patchHint(); renderKeyMap(); watch();
                }, { once: true });
                return;
            }
            var target = document.documentElement;
            if (!target || pendingObserver) return;
            pendingObserver = new MutationObserver(function () {
                patchHint();
                renderKeyMap();
                if (watch() && pendingObserver) {
                    pendingObserver.disconnect();
                    pendingObserver = null;
                }
            });
            pendingObserver.observe(target, { childList: true, subtree: true });
            patchHint();
            renderKeyMap();
            if (watch() && pendingObserver) {
                pendingObserver.disconnect();
                pendingObserver = null;
            }
        }
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', attach, { once: true });
        } else {
            attach();
        }
    }

    function boot() {
        patchHint();
        renderKeyMap();
        bindSwipe();
        waitForKeyRow();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
