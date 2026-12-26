// ---------- 游戏控制台界面 (UI & 编辑器) ----------
// 优化清单第 21 条：控制台能用 new Function 执行任意字符串并改写 20+ 个游戏全局，
// 单机场景下属于设计内的作弊/调试面板，但必须显式可控，避免上线后被当作漏洞入口。
// 开关优先级：URL 参数 console=off/0/false 关闭 > localStorage ws_console_enabled === '0' 关闭 > 默认开启。
// 关闭后仅屏蔽 UI 与执行入口，不影响游戏本体；如需彻底移除，构建时剔除本文件与 console-hijack.js。
(function() {
    let enabled = true;
    try {
        const q = new URLSearchParams(window.location.search).get('console');
        if (q !== null && ['off', '0', 'false', 'no'].indexOf(String(q).toLowerCase()) >= 0) enabled = false;
        if (localStorage.getItem('ws_console_enabled') === '0') enabled = false;
    } catch (e) { /* 存储或 URL 不可用时保持默认开启 */ }
    window.WS_CONSOLE_ENABLED = enabled;
    window.WS_setConsoleEnabled = function (on) {
        window.WS_CONSOLE_ENABLED = !!on;
        try { localStorage.setItem('ws_console_enabled', on ? '1' : '0'); } catch (e) {}
        console.log('[WS] 控制台已' + (on ? '开启' : '关闭') + '，刷新页面生效');
        return window.WS_CONSOLE_ENABLED;
    };
    if (!enabled) {
        // 关闭时补齐被屏蔽的全局，避免其它模块（command-system / console-hijack）因缺符号而抛错
        window.codeEditorOpen = false;
        window.pythonEditorActive = false;
        window.openCodeEditor = function () { console.warn('[WS] 控制台已关闭，openCodeEditor 不执行'); };
        window.closeCodeEditor = function () { /* no-op */ };
        console.log('[WS] 控制台已按开关关闭（?console=on 或 WS_setConsoleEnabled(true) 可恢复）。');
        return;
    }
    // 动态注入控制台样式
    const style = document.createElement('style');
    style.textContent = `
        .python-editor-panel {
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(10, 10, 20, 0.88);
            backdrop-filter: blur(16px);
            z-index: 10000;
            display: none;
            justify-content: center;
            align-items: center;
            font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
        }
        .editor-container {
            width: 85%;
            max-width: 1100px;
            height: 85%;
            background: linear-gradient(160deg, rgba(30,30,48,0.96), rgba(18,18,32,0.96));
            backdrop-filter: blur(22px);
            border-radius: 20px;
            border: 2px solid rgba(255,217,102,0.6);
            box-shadow: 0 0 30px rgba(0,0,0,0.8), 0 0 40px rgba(255,215,0,0.06);
            display: flex;
            flex-direction: column;
            overflow: hidden;
        }
        .editor-header {
            background: #2a2a3a;
            padding: 12px 20px;
            border-bottom: 1px solid #ffd966;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        .editor-header h3 {
            color: #ffd966;
            margin: 0;
            font-size: 1.4rem;
            letter-spacing: 1px;
        }
        .editor-header h3::before {
            content: "🎮 ";
        }
        .editor-controls button {
            background: #3a3a4e;
            border: none;
            color: white;
            padding: 6px 16px;
            border-radius: 20px;
            cursor: pointer;
            font-family: monospace;
            font-weight: bold;
            transition: 0.2s;
        }
        .editor-controls button.close-editor-btn {
            background: #7a2e2e;
        }
        .editor-controls button:hover {
            filter: brightness(1.1);
            transform: scale(1.02);
        }
        .main-editor-area {
            display: flex;
            flex: 1;
            min-height: 0;
            padding: 16px;
            gap: 16px;
        }
        .code-input-area {
            flex: 2;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .code-input-area label {
            color: #ccc;
            font-size: 0.9rem;
            font-weight: bold;
        }
        textarea.code-editor {
            flex: 1;
            background: #0a0a12;
            color: #f8f8f2;
            border: 1px solid #5a5a7a;
            border-radius: 12px;
            padding: 16px;
            font-family: 'Consolas', 'Monaco', monospace;
            font-size: 14px;
            line-height: 1.5;
            resize: none;
            outline: none;
            tab-size: 4;
        }
        .output-area {
            flex: 1.2;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .output-area label {
            color: #ccc;
            font-size: 0.9rem;
            font-weight: bold;
        }
        .output-console {
            background: #0a0a12;
            border: 1px solid #5a5a7a;
            border-radius: 12px;
            flex: 1;
            overflow-y: auto;
            padding: 12px;
            font-family: monospace;
            font-size: 13px;
            color: #e0e0e0;
            display: flex;
            flex-direction: column;
        }
        .output-content {
            flex: 1;
        }
        .output-console p {
            margin: 4px 0;
            white-space: pre-wrap;
            word-break: break-word;
            border-left: 2px solid #ffd966;
            padding-left: 8px;
        }
        .output-console .error-msg {
            color: #ff8575;
            border-left-color: #ff4444;
        }
        .output-console .success-msg {
            color: #a5d6ff;
        }
        .hint-line {
            color: #ffd966;
            border-left: none;
            text-align: center;
            font-size: 12px;
            margin-top: 8px;
            padding: 4px;
            background: rgba(255,217,102,0.1);
            border-radius: 6px;
        }
        .editor-footer {
            padding: 12px 20px;
            background: #2a2a3a;
            border-top: 1px solid #444;
            font-size: 12px;
            color: #aaa;
            text-align: center;
        }
        .editor-footer kbd {
            background: #000;
            padding: 2px 6px;
            border-radius: 6px;
            font-family: monospace;
            color: #ffd966;
        }
        .python-editor-panel.active {
            display: flex;
        }
    `;
    document.head.appendChild(style);

    // 创建控制台面板DOM
    const editorPanel = document.createElement('div');
    editorPanel.id = 'pythonCodeEditor';
    editorPanel.className = 'python-editor-panel';
    editorPanel.innerHTML = `
        <div class="editor-container">
            <div class="editor-header">
                <h3>游戏控制台</h3>
                <div class="editor-controls">
                    <button id="closeEditorBtn" class="close-editor-btn">✖ 关闭</button>
                </div>
            </div>
            <div class="main-editor-area">
                <div class="code-input-area">
                    <label>📝 代码编辑区 (JavaScript)</label>
                    <textarea id="codeEditorTextarea" class="code-editor" spellcheck="false" placeholder='# 直接修改变量或调用函数&#10;gold += 500&#10;print("金币 +500")&#10;&#10;# 恢复生命&#10;playerHP = currentMaxHp&#10;print("生命已回满")&#10;&#10;# 召唤敌人&#10;# summonEnemies(3, "block")'></textarea>
                </div>
                <div class="output-area">
                    <label>📟 输出控制台</label>
                    <div id="outputConsole" class="output-console">
                        <div class="output-content" id="outputContent">
                            <p style="color:#aaa;">✨ 就绪，按 Ctrl+Enter 运行代码</p>
                            <p style="color:#ffd966;">💡 可用变量: player, gold, level, enemies, boss, playerHP, currentMaxHp ...</p>
                            <p style="color:#ffd966;">💡 可用函数: print(msg), addItem(type, amount), summonEnemies(count, "block/black")</p>
                        </div>
                        <div class="hint-line">💡 按 Ctrl+F 清空输出区</div>
                    </div>
                </div>
            </div>
            <div class="editor-footer">
                <kbd>Ctrl+Enter</kbd> 运行代码 &nbsp;&nbsp;|&nbsp;&nbsp; <kbd>Ctrl+F</kbd> 清空输出 &nbsp;&nbsp;|&nbsp;&nbsp; <kbd>Esc</kbd> 关闭面板
            </div>
        </div>
    `;
    document.body.appendChild(editorPanel);

    const codeTextarea = document.getElementById('codeEditorTextarea');
    const outputContent = document.getElementById('outputContent');
    const closeBtn = document.getElementById('closeEditorBtn');

    window.codeEditorOpen = false;

    // 编辑器内的 print：私有函数，绝不改写 window.print。
    // 旧实现直接赋值 window.print，浏览器原生打印（Ctrl+P / 菜单打印）被永久劫持且从不还原。
    function wsPrint(...args) {
        const message = args.map(arg => {
            if (arg === null) return 'null';
            if (typeof arg === 'object') {
                try { return JSON.stringify(arg); } catch(e) { return String(arg); }
            }
            return String(arg);
        }).join(' ');
        addOutputMessage(message, 'normal');
    }
    /* new Function 的函数体只能在全局作用域查找变量，闭包内的 wsPrint 取不到，
       故挂一个非原生名的全局别名供注入使用（不触碰 window.print） */
    window.__wsPrint = wsPrint;

    function addOutputMessage(text, type = 'normal') {
        const p = document.createElement('p');
        p.textContent = text;
        if (type === 'error') p.classList.add('error-msg');
        else if (type === 'success') p.classList.add('success-msg');
        outputContent.appendChild(p);
        p.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        while (outputContent.children.length > 150) {
            outputContent.removeChild(outputContent.firstChild);
        }
    }

    function clearOutput() {
        while (outputContent.firstChild) {
            outputContent.removeChild(outputContent.firstChild);
        }
        addOutputMessage('✨ 输出已清空', 'success');
    }

    function runUserCode() {
        let code = codeTextarea.value;
        if (!code.trim()) {
            addOutputMessage('⚠️ 没有输入代码', 'error');
            return;
        }
        const originalConsoleLog = console.log;
        console.log = function(...args) {
            originalConsoleLog.apply(console, args);
            wsPrint(...args);
        };
        addOutputMessage(`>>> 执行代码 (${new Date().toLocaleTimeString()})`, 'success');
        try {
            const executeCode = new Function('player', 'enemies', 'boss', 'gold', 'level', 'exp', 'killCount', 'playerHP', 'currentMaxHp', 'normalAttackMult', 'skillDamageMult', 'talentPoints', 'inventorySlots', 'projectiles', 'cameraX', 'gameOver', 
                `try {
                    const print = window.__wsPrint;
                    const addItem = window.addItem;
                    const summonEnemies = window.summonEnemies;
                    const addGoldEarned = window.addGoldEarned;
                    const checkAchievements = window.checkAchievements;
                    const updatePanelUI = window.updatePanelUI;
                    const applyTalentEffects = window.applyTalentEffects;
                    const updatePlayerMaxHp = window.updatePlayerMaxHp;
                    let __gold = gold;
                    let __level = level;
                    let __exp = exp;
                    let __killCount = killCount;
                    let __playerHP = playerHP;
                    let __gameOver = gameOver;
                    ${code}
                    // 用户常直接写 playerHP = ... （见编辑器占位示例），此时改的是形参而非 __playerHP，
                    // 这里把形参的改动同步回来，保证控制台的改血操作真正落到 __playerHP。
                    if (typeof playerHP === 'number' && !isNaN(playerHP)) __playerHP = playerHP;
                    if (typeof __gold !== 'undefined') window.gold = __gold;
                    if (typeof __level !== 'undefined') window.level = __level;
                    if (typeof __exp !== 'undefined') window.exp = __exp;
                    if (typeof __killCount !== 'undefined') window.killCount = __killCount;
                    if (typeof __playerHP !== 'undefined' && !isNaN(__playerHP)) {
                        // 旧逻辑取 window.currentMaxHp，而它恒为 undefined，Math.min(undefined, n) 得到 NaN，
                        // 控制台一改血量 playerHP 就变成 NaN。这里优先用注入的 currentMaxHp，取不到时不设上限。
                        const __maxHp = (typeof currentMaxHp === 'number' && isFinite(currentMaxHp) && currentMaxHp > 0)
                            ? currentMaxHp
                            : ((typeof window.currentMaxHp === 'number' && isFinite(window.currentMaxHp) && window.currentMaxHp > 0) ? window.currentMaxHp : 0);
                        window.playerHP = (__maxHp > 0) ? Math.min(__maxHp, Math.max(0, __playerHP)) : Math.max(0, __playerHP);
                        // playerHP 是 constants.js 的顶层 let，写 window 同名属性不会影响真实血量；
                        // 优先走 setPlayerHP 受控写入，保证控制台改血真正生效且不会是 NaN。
                        if (typeof window.setPlayerHP === 'function') window.setPlayerHP(__playerHP);
                    }
                    // X2#12：gameOver 是 constants.js 的顶层 let，旧实现只按值传入形参，
                    // 用户写 gameOver = true 完全是空操作（重开按钮之外没有任何写回通道）。
                    // 与 playerHP 同处理：先接住形参改动，再走受控写入。
                    if (typeof gameOver === 'boolean') __gameOver = gameOver;
                    if (typeof __gameOver === 'boolean' && typeof window.setGameOver === 'function') {
                        window.setGameOver(__gameOver);
                    }
                    if (window.panelVisible && typeof updatePanelUI === 'function') updatePanelUI();
                    if (typeof checkAchievements === 'function') checkAchievements();
                    if (typeof updatePlayerMaxHp === 'function') updatePlayerMaxHp();
                    if (typeof applyTalentEffects === 'function') applyTalentEffects();
                    return { success: true };
                } catch(err) {
                    throw err;
                }`);
            executeCode(player, enemies, boss, gold, level, exp, killCount, playerHP, currentMaxHp, normalAttackMult, skillDamageMult, talentPoints, inventorySlots, projectiles, cameraX, gameOver);
            addOutputMessage('✅ 代码执行完毕', 'success');
            if (window.panelVisible && typeof updatePanelUI === 'function') updatePanelUI();
            if (typeof checkAchievements === 'function') checkAchievements();
        } catch (err) {
            addOutputMessage(`❌ 运行错误: ${err.message}`, 'error');
        } finally {
            console.log = originalConsoleLog;
        }
    }

    function openCodeEditor() {
        if (window.codeEditorOpen) return;
        window.codeEditorOpen = true;
        editorPanel.classList.add('active');
        editorPanel.style.display = 'flex';
        /* X2#16：本面板本质是“在游戏页里执行任意 JS”（new Function 直通窗口作用域），
           属于开发者工具级能力，无法在不破坏 gold/playerHP 等窗口变量读写的前提下彻底沙箱化。
           已做的收口：改血/改结束状态走 constants.js 的受控写入 API（setPlayerHP / setGameOver），
           越界与非法值被截断。这里在编辑器占位文案上明确告知风险边界。 */
        codeTextarea.value = '# 游戏控制台（开发者工具：会执行任意 JavaScript，请勿在他人设备上开放）\n# 修改变量或调用函数\n# gold += 1000\n# playerHP = currentMaxHp\n# gameOver = true   # 触发游戏结束（经 setGameOver 受控写回）\n# print("hello")';
        clearOutput();
        addOutputMessage('🎮 控制台已激活 (JavaScript 运行时)', 'success');
        codeTextarea.focus();
    }

    function closeCodeEditor() {
        if (!window.codeEditorOpen) return;
        window.codeEditorOpen = false;
        editorPanel.classList.remove('active');
        editorPanel.style.display = 'none';
        canvas.focus();
    }

    closeBtn.onclick = closeCodeEditor;
    editorPanel.addEventListener('click', (e) => { if (e.target === editorPanel) closeCodeEditor(); });

    codeTextarea.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            runUserCode();
        } else if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
            e.preventDefault();
            clearOutput();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            closeCodeEditor();
        }
    });

    window.openCodeEditor = openCodeEditor;
    window.closeCodeEditor = closeCodeEditor;
    window.pythonEditorActive = () => window.codeEditorOpen;
    editorPanel.style.display = 'none';
})();