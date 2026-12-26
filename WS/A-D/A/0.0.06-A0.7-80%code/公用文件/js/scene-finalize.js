/* =====================================================================
 * scene-finalize.js —— 场景初始化收尾（公用）
 * 优化清单第 19 条：原来两个 HTML 末尾各有一段几乎相同的内联初始化脚本
 * （MAP_CHUNKS / WORLD_W / genSpawnPoints / loadSaveStarImage / initFromURL /
 *   initTalents / initAchievements / applyTalentEffects / updatePlayerMaxHp / loop），
 * 现统一由本文件按 window.WS_SCENE_CONFIG 执行。
 *
 * 与原来的差异只有一处：prison 的「终局跳转森林」由配置 finalRedirect 驱动，
 * 黑屋未配置则跳过，等价于原逻辑。
 * ===================================================================== */

(function () {
    var cfg = window.WS_SCENE_CONFIG || {};

    /* 地图尺寸（constants.js 里是顶层 let，此处按原 HTML 的方式重新赋值） */
    MAP_CHUNKS = cfg.mapChunks || 20;
    WORLD_W = MAP_CHUNKS * CHUNK_SIZE;
    genSpawnPoints();

    loadSaveStarImage();
    initFromURL();

    /* ---------- 终局跳转判定（可重复调用） ----------
       原实现是一次性 IIFE 片段，且用 throw new Error('跳转至森林') 中止初始化；
       抽成函数后才能被"BOSS 击败处理"再次调用。返回值：true=已触发跳转。
       注意 bossDefeated 是 constants.js 的顶层 let，从不等于 window.bossDefeated，
       两处都必须读，并兜底读存档终局标记（bd / bossDefeated）。 */
    function checkFinalRedirect() {
        if (!cfg.finalRedirect) return false;
        var done = (typeof bossDefeated !== 'undefined' && bossDefeated === true) || window.bossDefeated === true;
        if (!done) {
            try {
                var _rawSave = wsSafeGet((window.WS_KEYS && window.WS_KEYS.SAVE) || 'black_room_prison_save');
                if (_rawSave) {
                    var _d = JSON.parse(_rawSave);
                    if (_d && (_d.bd === true || _d.bossDefeated === true)) done = true;
                }
            } catch (e) {}
        }
        if (!done) return false;
        window.hasManualSave = true;   // 终局跳转前放行，避免 beforeunload 拦截弹窗
        window.location.replace(window.WS_url(cfg.finalRedirect));
        return true;
    }
    window.WSCheckFinalRedirect = checkFinalRedirect;

    /* ---------- 场景 BGM ----------
       原实现只读 cfg.bgm 却从未创建 audio，两个场景的背景音乐实际上都没播过。
       浏览器禁止自动播放，故首次用户交互（点击/按键/触摸）后再 play()；失败静默忽略。

       优化 4.6（懒加载）：
       1. 创建实例时不再 preload='auto'，改为 preload='none'，页面解析期不发任何音频请求；
       2. 音频真正加载发生在「首屏绘制完成 + 空闲时段」（WSAudio.prime），不阻塞首屏与主循环；
       3. 实例经 WSAudio 按绝对 URL 复用，同一曲目重复请求拿到同一个 Audio；
       4. 加载/解码失败静默降级为无声，不影响游戏运行。 */
    var _sceneBgm = null;
    var _sceneBgmOpts = { loop: true, volume: 0.45 };   // 适中人声音量，不盖住音效

    /* 取共享实例：只创建对象，不请求资源；无 audio-lazy.js 时退回自建（仍为 preload='none'） */
    function sceneBgmInstance() {
        if (_sceneBgm) return _sceneBgm;
        if (!cfg.bgm) return null;
        try {
            if (window.WSAudio && typeof window.WSAudio.get === 'function') {
                _sceneBgm = window.WSAudio.get(cfg.bgm, _sceneBgmOpts);
            } else {
                var src = (typeof window.WS_url === 'function') ? window.WS_url(cfg.bgm) : cfg.bgm;
                _sceneBgm = new Audio();          // 先设 preload 再赋 src，避免赋值 src 时提前拉取
                _sceneBgm.preload = 'none';
                _sceneBgm.loop = true;
                _sceneBgm.volume = 0.45;
                _sceneBgm.src = src;
            }
        } catch (e) {
            _sceneBgm = null;
        }
        return _sceneBgm;
    }

    function initSceneBgm() {
        if (!cfg.bgm) return;          // 黑屋 cfg.bgm 为 null：不创建、不请求资源
        try {
            if (!sceneBgmInstance()) return;   // 环境不支持/创建失败：静默跳过，游戏照常运行
            var started = false;
            var interacted = false;
            function tryPlay() {
                if (started || !_sceneBgm) return;
                try {
                    var p = _sceneBgm.play();
                    if (p && typeof p.then === 'function') {
                        p.then(function () { started = true; detach(); }).catch(function () { /* 静默：等下一次交互 */ });
                    } else {
                        started = true;
                        detach();
                    }
                } catch (e) { /* 静默：不支持或被策略拒绝 */ }
            }
            var evs = ['pointerdown', 'keydown', 'touchstart'];
            function onEv() { interacted = true; tryPlay(); }
            function detach() {
                for (var i = 0; i < evs.length; i++) window.removeEventListener(evs[i], onEv);
            }
            for (var i = 0; i < evs.length; i++) window.addEventListener(evs[i], onEv, { passive: true });

            /* 懒加载：首屏完成后的空闲时段异步拉取音频（幂等、不阻塞、失败静默）。
               若加载完成时用户已经交互过，则立即补播，避免要再点一次才有声音。 */
            if (window.WSAudio && typeof window.WSAudio.prime === 'function') {
                window.WSAudio.prime(cfg.bgm, {
                    loop: true,
                    volume: 0.45,
                    onReady: function () { if (interacted) tryPlay(); }
                });
            }
            window.WS_SCENE_BGM = _sceneBgm;
        } catch (err) {
            _sceneBgm = null;
        }
    }
    initSceneBgm();

    if (checkFinalRedirect()) return;   // 已启动终局跳转，不再初始化本场景

    if (typeof initTalents === 'function') initTalents(learnedTalents, talentPoints);
    if (typeof initAchievements === 'function') initAchievements(achievementsUnlocked, totalGoldEarned, bossDefeated);
    if (typeof applyTalentEffects === 'function') applyTalentEffects();
    if (typeof updatePlayerMaxHp === 'function') updatePlayerMaxHp();
    requestAnimationFrame(loop);
})();
