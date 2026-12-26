// 全局设置管理（帧率、BOSS战音乐开关）—— 适用于所有页面
(function() {
    let settings = {
        fpsLimit: 0,        // 0=无限制, 30, 60, 144
        bossMusicEnabled: true
    };
    
    function loadSettings() {
        const stored = localStorage.getItem('ws_global_settings');
        if (stored) {
            try {
                const s = JSON.parse(stored);
                if (s.fpsLimit !== undefined) settings.fpsLimit = s.fpsLimit;
                if (s.bossMusicEnabled !== undefined) settings.bossMusicEnabled = s.bossMusicEnabled;
            } catch(e) {}
        }
        applyMusicState();
    }
    
    function saveSettings() {
        // X1 P-12：写入设置同样要兜住 storage 异常（配额超限 / 隐私模式），
        // 否则保存按钮的 onclick 会直接抛错，面板关不掉、也看不到任何提示。
        try {
            localStorage.setItem('ws_global_settings', JSON.stringify(settings));
            return true;
        } catch (e) {
            console.warn('[设置] 保存失败', e);
            return false;
        }
    }
    
    function getFPSLimit() {
        return settings.fpsLimit;
    }
    
    function setFPSLimit(limit) {
        settings.fpsLimit = limit;
        saveSettings();
    }
    
    function isBossMusicEnabled() {
        return settings.bossMusicEnabled;
    }
    
    function setBossMusicEnabled(enabled) {
        settings.bossMusicEnabled = enabled;
        saveSettings();
        applyMusicState();
    }
    
    function applyMusicState() {
        // Music（bgm.js）自带 setEnabled，直接下发开关状态即可
        if (typeof Music !== 'undefined' && Music.setEnabled) {
            Music.setEnabled(settings.bossMusicEnabled);
        }
    }
    
    // 暴露全局 API
    window.WSSettings = {
        loadSettings,
        getFPSLimit,
        setFPSLimit,
        isBossMusicEnabled,
        setBossMusicEnabled,
        applyMusicState,
        openSettingsPanel  // 便于控制台测试
    };
    
    // 创建/获取设置面板元素
    let settingsPanel = null;
    function ensureSettingsPanel() {
        if (settingsPanel) return settingsPanel;
        const panel = document.createElement('div');
        panel.id = 'globalSettingsPanel';
        panel.className = 'settings-panel';
        panel.style.display = 'none';
        panel.innerHTML = `
            <div class="settings-header">
                <h3>⚙️ 全局设置</h3>
                <button id="closeSettingsPanel">✖</button>
            </div>
            <div class="settings-item">
                <label>帧率限制（帧/秒）</label>
                <select id="fpsLimitSelect">
                    <option value="0">无限制</option>
                    <option value="30">30</option>
                    <option value="60">60</option>
                    <option value="144">144</option>
                </select>
                <div class="hint">* 限制帧率可降低CPU/GPU占用，游戏将按此帧率运行</div>
            </div>
            <div class="settings-item">
                <label>BOSS战音乐</label>
                <input type="checkbox" id="bossMusicCheckbox"> 开启
            </div>
            <div class="settings-item" id="touchLayoutRow" style="display:none">
                <label>触屏布局</label>
                <button id="openTouchLayoutBtn" style="padding:8px 14px;border-radius:10px;border:1px solid rgba(150,190,255,.35);background:rgba(90,130,200,.35);color:#e6f0ff;font-size:13px">调整摇杆 / 按键</button>
                <div class="hint">* 仅触屏设备可用：在屏幕上点按/拖动设定摇杆位置，滑块调整按键大小与透明度，设置自动保存</div>
            </div>
            <div class="settings-footer">
                <button id="saveSettingsBtn">保存</button>
            </div>
        `;
        document.body.appendChild(panel);
        settingsPanel = panel;
        
        // 绑定事件
        const closeBtn = panel.querySelector('#closeSettingsPanel');
        const fpsSelect = panel.querySelector('#fpsLimitSelect');
        const musicCheck = panel.querySelector('#bossMusicCheckbox');
        const saveBtn = panel.querySelector('#saveSettingsBtn');
        
        closeBtn.onclick = () => { panel.style.display = 'none'; };

        // 触屏布局入口（仅触屏设备可见）：交由 touch-common.js 的统一引擎处理
        const touchBtn = panel.querySelector('#openTouchLayoutBtn');
        if (touchBtn) {
            touchBtn.onclick = () => {
                panel.style.display = 'none';
                if (window.WSTouch && window.WSTouch.openLayoutPanel) {
                    window.WSTouch.openLayoutPanel();
                } else {
                    showToast('当前设备不支持触屏布局调整');
                }
            };
        }
        saveBtn.onclick = () => {
            // X1 P-12：保存按钮整条链路加异常捕获。setFPSLimit / setBossMusicEnabled 会落到
            // saveSettings 与 applyMusicState（后者要动 <audio>），任一环节抛错都不能让面板卡住。
            try {
                const newLimit = parseInt(fpsSelect.value);
                const newMusic = musicCheck.checked;
                setFPSLimit(newLimit);
                setBossMusicEnabled(newMusic);
                showToast('设置已保存');
            } catch (err) {
                console.warn('[设置] 保存按钮执行失败', err);
                showToast('设置保存失败，请检查浏览器存储权限');
            } finally {
                panel.style.display = 'none';
            }
        };
        
        // 点击空白区域关闭
        document.addEventListener('click', (e) => {
            if (panel.style.display === 'block' && !panel.contains(e.target) && e.target !== document.getElementById('settingsBtn')) {
                panel.style.display = 'none';
            }
        });
        
        return panel;
    }
    
    function openSettingsPanel() {
        const panel = ensureSettingsPanel();
        const fpsSelect = document.getElementById('fpsLimitSelect');
        const musicCheck = document.getElementById('bossMusicCheckbox');
        const touchRow = document.getElementById('touchLayoutRow');
        if (fpsSelect) fpsSelect.value = settings.fpsLimit;
        if (musicCheck) musicCheck.checked = settings.bossMusicEnabled;
        /* 触屏布局入口：只在触屏设备出现，桌面端保持原样 */
        if (touchRow) {
            const isTouch = !!(window.WSTouch && window.WSTouch.isTouchDevice && window.WSTouch.isTouchDevice());
            touchRow.style.display = isTouch ? '' : 'none';
        }
        panel.style.display = 'block';
    }
    
    // 监听 Q 键（KeyQ）
    document.addEventListener('keydown', (e) => {
        if (e.code === 'KeyQ') {
            e.preventDefault();
            openSettingsPanel();
        }
    });
    
    // BOSS 战页面没有 gameButtonsContainer（该 id 仅存在于 主页\index.html），
    // 旧实现 container 恒为 null，整个函数是死代码，桌面端只能靠隐藏快捷键 Q。
    // 现改为 body 兜底；BOSS 战 style.css 未定义 .settings-panel / .btn-settings，
    // 故在此注入一份极简样式，并把按钮固定在右上角（顶部是玩家血条、底部是 BOSS 血条，均不遮挡）。
    function ensureSettingsEntryStyle() {
        if (document.getElementById('wsBossSettingsStyle')) return;
        const st = document.createElement('style');
        st.id = 'wsBossSettingsStyle';
        st.textContent = [
            '#settingsBtn { position: fixed; right: 16px; top: 16px; z-index: 30;',
            '  padding: 6px 14px; font-family: inherit; font-size: 13px; letter-spacing: 1px;',
            '  color: #e8e2ff; background: rgba(28, 22, 48, 0.85);',
            '  border: 1px solid rgba(140, 100, 255, 0.55); border-radius: 6px; cursor: pointer; }',
            '#settingsBtn:hover { background: rgba(60, 46, 100, 0.95); }',
            '#globalSettingsPanel { position: fixed; right: 16px; top: 56px; z-index: 31;',
            '  min-width: 240px; padding: 14px 16px; font-size: 13px; line-height: 1.7;',
            '  color: #e8e2ff; background: rgba(12, 9, 22, 0.96);',
            '  border: 1px solid rgba(140, 100, 255, 0.45); border-radius: 8px; }',
            '#globalSettingsPanel .settings-header { display: flex; align-items: center;',
            '  justify-content: space-between; margin-bottom: 8px; font-size: 14px; }',
            '#globalSettingsPanel .settings-item { margin: 8px 0; }',
            '#globalSettingsPanel select, #globalSettingsPanel button { font-family: inherit;',
            '  font-size: 13px; color: #e8e2ff; background: rgba(40, 32, 66, 0.9);',
            '  border: 1px solid rgba(140, 100, 255, 0.45); border-radius: 6px; padding: 4px 8px; cursor: pointer; }',
            '#globalSettingsPanel .hint { color: #9b93b8; font-size: 11px; margin-top: 4px; }'
        ].join('\n');
        document.head.appendChild(st);
    }

    function addSettingsButtonIfNeeded() {
        // 触屏端 touch.js 已自带常驻"设置"胶囊按钮（左下方），此处不再重复建入口
        const isTouchEnv = (function () {
            try {
                if (typeof Touch !== 'undefined' && Touch && typeof Touch.isTouch === 'function') return Touch.isTouch();
                const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
                return ((navigator.maxTouchPoints || 0) > 0 || ('ontouchstart' in window)) && coarse;
            } catch (e) { return false; }
        })();
        if (isTouchEnv) return;
        const host = document.getElementById('gameButtonsContainer');
        const container = host || document.body;
        if (!container) return;
        if (document.getElementById('settingsBtn')) return;
        const btn = document.createElement('button');
        btn.id = 'settingsBtn';
        btn.className = 'btn btn-settings';
        btn.type = 'button';
        btn.textContent = '⚙ 设置';
        btn.title = '帧率 / BOSS 战音乐（快捷键 Q）';
        btn.onclick = openSettingsPanel;
        /* 只有 BOSS 战页面（无 gameButtonsContainer）需要注入兜底样式 */
        if (!host) ensureSettingsEntryStyle();
        container.appendChild(btn);
    }
    
    function init() {
        loadSettings();
        addSettingsButtonIfNeeded();
        // 等待 Music 对象加载完成
        function waitForMusic() {
            if (typeof Music !== 'undefined' && Music.setEnabled) {
                applyMusicState();
            } else {
                setTimeout(waitForMusic, 100);
            }
        }
        waitForMusic();
    }
    
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();