/* =====================================================================
 * audio-lazy.js —— 音频懒加载与实例复用（优化 4.6）
 *
 * 目标（与报告 4.6 对应）：
 *   1. 不在页面解析期抢占带宽：创建 Audio 时一律 preload='none'，绝不请求资源；
 *   2. 懒加载：首个场景初始化完成、首屏绘制结束后，才在空闲时段异步加载音频；
 *   3. 不阻塞：加载全程异步（事件 + Promise），不进入主循环，不阻塞首屏；
 *   4. 失败不影响运行：任何异常与解码失败都被吞掉，返回 null，调用方按"无声"继续；
 *   5. 复用：同一 src 的多次请求共享同一个 Audio 实例，不重复创建、不重复下载。
 *
 * 对外 API（window.WSAudio）：
 *   get(src, opts)   → 同步取共享实例（不发起加载）；环境不支持或创建失败时返回 null。
 *                      已创建的曲目即使加载失败，仍返回同一共享实例（不重试、不重复请求），
 *                      保证调用方总能拿到对象，不会因 null 抛错。
 *   load(src, opts)  → 异步加载，返回 Promise<Audio|null>，永不 reject
 *   prime(src, opts) → 首屏完成后排队异步加载（真正意义上的懒加载入口，幂等）
 *   isFailed(src)    → 该 src 是否已确认加载失败
 *   stats()          → 缓存/失败/加载中的数量，仅用于调试
 *
 * 约定：src 一律经 window.WS_url 解析成绝对 URL 加入缓存键，
 * 同一文件用不同相对写法请求时仍命中同一实例。
 * ===================================================================== */
(function (global) {
    'use strict';

    var cache = Object.create(null);     // key -> Audio（同一 src 复用同一实例）
    var pending = Object.create(null);   // key -> Promise（并发请求合并为一次加载）
    var failed = Object.create(null);    // key -> true（已确认失败，不再重试、不打扰业务）
    var raf = global.requestAnimationFrame || function (cb) { return global.setTimeout(cb, 16); };

    function audioSupported() {
        try { return typeof global.Audio === 'function'; } catch (e) { return false; }
    }

    /* 统一解析为绝对 URL，保证相对写法不同但实际同一文件时命中同一缓存键 */
    function normalize(src) {
        var s = String(src == null ? '' : src);
        if (!s) return '';
        try {
            if (typeof global.WS_url === 'function') return global.WS_url(s);
        } catch (e) { /* 兜底继续 */ }
        try {
            if (typeof global.URL === 'function' && global.document && global.document.baseURI) {
                return new global.URL(s, global.document.baseURI).href;
            }
        } catch (e) { /* 兜底用原串 */ }
        return s;
    }

    /* 同步取共享实例：只创建对象，不请求资源（preload='none'）。
       已缓存实例优先返回（含加载失败后已标记 failed 者），使调用方永远拿到可安全使用的对象。 */
    function get(src, opts) {
        var key = normalize(src);
        if (!key || !audioSupported()) return null;
        if (cache[key]) return cache[key];   // 复用：已创建的实例直接返回
        if (failed[key]) return null;        // 已失败：静默，按无声处理
        var o = opts || {};
        try {
            var a = new global.Audio();
            a.preload = 'none';              // 关键：不在创建时占用带宽/解码
            a.loop = !!o.loop;
            a.volume = (typeof o.volume === 'number') ? o.volume : 1;
            a.addEventListener('error', function () {
                failed[key] = true;
                try { if (typeof o.onError === 'function') o.onError(key); } catch (e) { /* 静默 */ }
            });
            a.src = key;
            cache[key] = a;
            return a;
        } catch (e) {
            failed[key] = true;              // 环境不支持 Audio：不影响游戏运行
            return null;
        }
    }

    /* 异步加载：并发请求合并；成功 resolve(实例)，失败 resolve(null)，永不 reject */
    function load(src, opts) {
        var key = normalize(src);
        if (!key || !audioSupported()) return Promise.resolve(null);
        if (pending[key]) return pending[key];                      // 并发合并
        var a = cache[key];
        if (a && a.readyState >= 3) return Promise.resolve(a);      // 已可播：直接复用
        if (failed[key]) return Promise.resolve(null);
        a = get(src, opts);
        if (!a) return Promise.resolve(null);

        pending[key] = new Promise(function (resolve) {
            var settled = false;
            function cleanup() {
                try {
                    a.removeEventListener('canplaythrough', onOk);
                    a.removeEventListener('loadeddata', onOk);
                    a.removeEventListener('error', onErr);
                } catch (e) { /* 静默 */ }
            }
            function finish(ok) {
                if (settled) return;
                settled = true;
                cleanup();
                delete pending[key];
                if (!ok) failed[key] = true;
                resolve(ok ? a : null);
            }
            function onOk() { finish(true); }
            function onErr() { finish(false); }
            a.addEventListener('canplaythrough', onOk);
            a.addEventListener('loadeddata', onOk);
            a.addEventListener('error', onErr);
            try {
                a.preload = 'auto';      // 只在真正要加载时才放开
                a.load();
            } catch (e) {
                finish(false);               // 加载失败：不影响游戏运行
            }
        });
        return pending[key];
    }

    /* 空闲时段调度：requestIdleCallback 优先，降级 setTimeout */
    function whenIdle(fn) {
        try {
            if (typeof global.requestIdleCallback === 'function') {
                global.requestIdleCallback(fn, { timeout: 3000 });
                return;
            }
        } catch (e) { /* 降级 */ }
        global.setTimeout(fn, 1200);
    }

    /* 首屏完成后再排队：load 事件 + 双 rAF 之后才进入空闲回调 */
    function afterFirstPaint(fn) {
        function arm() {
            raf(function () {
                raf(function () { whenIdle(fn); });
            });
        }
        try {
            var doc = global.document;
            if (!doc || doc.readyState === 'complete') arm();
            else global.addEventListener('load', arm, { once: true });
        } catch (e) {
            whenIdle(fn);
        }
    }

    /* 懒加载入口：幂等，重复调用只会命中同一个实例/同一个 Promise */
    function prime(src, opts) {
        var key = normalize(src);
        if (!key) return;
        var o = opts || {};
        afterFirstPaint(function () {
            try {
                var p = load(key, o);
                if (p && typeof p.then === 'function') {
                    p.then(function (a) {
                        try {
                            if (a && typeof o.onReady === 'function') o.onReady(a);
                            else if (!a && typeof o.onError === 'function') o.onError(key);
                        } catch (e) { /* 回调异常同样静默，不影响运行 */ }
                    }, function () { /* 永不 reject，双保险 */ });
                }
            } catch (e) { /* 静默：加载失败不影响运行 */ }
        });
    }

    function isFailed(src) { return !!failed[normalize(src)]; }

    function stats() {
        return {
            cached: Object.keys(cache).length,
            loading: Object.keys(pending).length,
            failed: Object.keys(failed).length
        };
    }

    global.WSAudio = {
        get: get,
        load: load,
        prime: prime,
        isFailed: isFailed,
        stats: stats
    };
})(window);
