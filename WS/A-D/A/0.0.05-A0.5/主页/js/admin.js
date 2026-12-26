// ========== admin.js ==========
// 管理员功能（需要登录且 role === 'admin'）

(function() {
    // 存储键名统一来源（优化清单第 2 条），禁止手写字符串
    var STORAGE_KEYS = window.WS_KEYS || { USERS: 'ws_users', TOKEN: 'ws_token', PENDING_SAVE: 'ws_pending_save', SAVE: 'black_room_prison_save' };

    // ---------- 获取用户数据 ----------
    // 优化清单第 22 条：用户名进入 innerHTML / 属性前统一转义，防止 < > & " 破坏 DOM 结构
function escapeHtml(v) {
    return String(v === null || v === undefined ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getUsers() {
        const raw = localStorage.getItem(STORAGE_KEYS.USERS);
        if (raw) {
            try { return JSON.parse(raw); } catch(e) {}
        }
        return {};
    }

    function saveUsers(users) {
        // 与 P-11 同类：账户写盘属关键路径，storage 异常必须被捕获并告知，不能静默失败
        try {
            localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(users));
            return true;
        } catch (e) {
            console.warn('[管理] 账户数据写入失败', e);
            if (typeof showToast === 'function') showToast('账户数据保存失败，请清理浏览器存储空间');
            return false;
        }
    }

    // ---------- 创建管理面板（只创建一次） ----------
    let panel = null;
    function createAdminPanel() {
        if (panel) return panel;
        const div = document.createElement('div');
        div.id = 'adminPanel';
        div.className = 'admin-panel';
        div.style.display = 'none';
        div.innerHTML = `
            <div class="admin-panel-content">
                <div class="admin-header">
                    <h3>⚙️ 管理员控制台</h3>
                    <button id="closeAdminPanel" class="reset-pwd-btn">关闭</button>
                </div>
                <div class="user-list" id="userList"></div>
                <div class="admin-actions">
                    <button id="exportUsersBtn">📤 导出账户数据</button>
                    <button id="importUsersBtn">📥 导入账户数据</button>
                </div>
                <input type="file" id="adminFileInput" accept=".json" style="display:none;">
            </div>
        `;
        document.body.appendChild(div);
        panel = div;

        // 绑定事件
        document.getElementById('closeAdminPanel').addEventListener('click', function() {
            panel.style.display = 'none';
        });

        document.getElementById('exportUsersBtn').addEventListener('click', function() {
            exportUsers();
        });

        document.getElementById('importUsersBtn').addEventListener('click', function() {
            document.getElementById('adminFileInput').click();
        });

        document.getElementById('adminFileInput').addEventListener('change', function(e) {
            if (e.target.files[0]) {
                importUsers(e.target.files[0]);
                e.target.value = '';
            }
        });

        return panel;
    }

    // ---------- 渲染用户列表 ----------
    function renderUserList() {
        const users = getUsers();
        const list = document.getElementById('userList');
        if (!list) return;
        list.innerHTML = '';
        for (const [username, data] of Object.entries(users)) {
            const item = document.createElement('div');
            item.className = 'user-item';
            const roleText = data.role === 'admin' ? '管理员' : '普通用户';
            const canSave = data.canSave !== false;
            item.innerHTML = `
                <div class="user-info">
                    <span><strong>${escapeHtml(username)}</strong></span>
                    <span style="color:${data.role === 'admin' ? '#ffd700' : '#aaa'};">
                        ${roleText}
                    </span>
                    <label>
                        <input type="checkbox" class="can-save-check" data-username="${escapeHtml(username)}" ${canSave ? 'checked' : ''}>
                        允许存档
                    </label>
                </div>
                <button class="reset-pwd-btn" data-username="${escapeHtml(username)}">重置密码</button>
            `;
            list.appendChild(item);
        }

        // 绑定事件：切换存档权限
        list.querySelectorAll('.can-save-check').forEach(cb => {
            cb.addEventListener('change', function() {
                const username = this.dataset.username;
                const users = getUsers();
                if (users[username]) {
                    users[username].canSave = this.checked;
                    saveUsers(users);
                    // 如果当前登录用户是此用户，更新会话中的 canSave
                    const current = window.getCurrentUser();
                    if (current && current.username === username) {
                        const tokenData = { ...current, canSave: this.checked };
                        const token = btoa(unescape(encodeURIComponent(JSON.stringify(tokenData))));
                        sessionStorage.setItem(STORAGE_KEYS.TOKEN, token);
                        // 刷新界面提示
                        const warn = document.getElementById('permissionWarning');
                        if (this.checked) {
                            warn.style.display = 'none';
                        } else {
                            warn.style.display = 'block';
                        }
                    }
                }
            });
        });

        // 绑定事件：重置密码（弹出 prompt）
        list.querySelectorAll('.reset-pwd-btn').forEach(btn => {
            btn.addEventListener('click', function() {
                const username = this.dataset.username;
                const newPwd = prompt(`为 ${username} 设置新密码（至少6位）`);
                if (newPwd && newPwd.length >= 6) {
                    resetPassword(username, newPwd);
                } else if (newPwd !== null) {
                    showToast('密码长度至少6位');
                }
            });
        });
    }

    // ---------- 重置密码 ----------
    // X2#11 修复三处：
    // 1) 管理按钮只是被隐藏，函数本身没有任何身份校验 —— 打开控制台直接调用
    //    resetPassword('admin', 'x') 即可改任意账号密码。此处补 role 校验。
    // 2) 弱盐：原 salt = Math.random().toString(36).substring(2,10) 约 41 bit 且来自
    //    非密码学随机源，与 auth.js randomSalt()（crypto.getRandomValues 16 字节 / 128 bit）
    //    强度不一致。改为统一走 window.randomSalt。
    // 3) 漏写 algo：原实现只更新 hash/salt，账户仍被 loginUser 判为“旧格式”走 legacyHash
    //    校验，导致重置后立刻提示密码错误。必须同时写入 algo 与 iter。
    // 另加：重置前要求输入操作者自己的管理员密码做二次确认，并写审计日志。
    async function resetPassword(username, newPassword) {
        const current = (typeof window.getCurrentUser === 'function') ? window.getCurrentUser() : null;
        if (!current || current.role !== 'admin') {
            showToast('仅管理员可重置密码');
            return;
        }
        if (typeof window.hashPassword !== 'function') {
            showToast('密码模块未就绪，请刷新页面后重试');
            return;
        }
        const users = getUsers();
        if (!users[username]) {
            showToast('用户不存在');
            return;
        }
        const self = users[current.username];
        if (!self || !self.salt || !self.hash || self.algo !== 'PBKDF2-SHA256') {
            showToast('无法校验操作者身份，请重新登录后再操作');
            return;
        }

        // 高危操作二次确认：输入当前管理员自己的密码
        const confirmPwd = prompt('重置他人密码属于高危操作\n请输入你自己的管理员密码以确认（取消则放弃）');
        if (confirmPwd === null) return;
        let confirmHash;
        try {
            confirmHash = await window.hashPassword(confirmPwd, self.salt, self.iter || 100000);
        } catch (e) {
            console.warn('[管理] 操作者密码校验失败', e);
            showToast('密码校验失败，请重试');
            return;
        }
        if (confirmHash !== self.hash) {
            showToast('管理员密码错误，已取消重置');
            return;
        }

        const salt = (typeof window.randomSalt === 'function')
            ? window.randomSalt()
            : (function () {
                // auth.js 未加载时的兜底：仍用 CSPRNG，绝不再退回 Math.random()
                const buf = new Uint8Array(16);
                crypto.getRandomValues(buf);
                return Array.from(buf).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
            })();
        let hashed;
        try {
            hashed = await window.hashPassword(newPassword, salt);
        } catch (e) {
            console.warn('[管理] 新密码计算失败', e);
            showToast('密码计算失败，请重试');
            return;
        }
        users[username].hash = hashed;
        users[username].salt = salt;
        users[username].algo = 'PBKDF2-SHA256';
        users[username].iter = 100000;
        if (saveUsers(users) === false) return;
        writeAudit('resetPassword', current.username, username);
        showToast(`用户 ${username} 密码已重置`);
        renderUserList(); // 刷新列表
    }

    // ---------- 管理操作审计 ----------
    // 只记录“谁在何时对谁做了什么”，不落任何密码、盐或哈希片段
    function writeAudit(action, actor, target) {
        try {
            const KEY = 'ws_admin_audit';
            const log = JSON.parse(localStorage.getItem(KEY) || '[]');
            if (!Array.isArray(log)) return;
            log.push({ at: Date.now(), action: action, actor: actor, target: target });
            while (log.length > 200) log.shift();
            localStorage.setItem(KEY, JSON.stringify(log));
        } catch (e) {
            console.warn('[管理] 审计日志写入失败', e);
        }
    }

    // ---------- 导出账户数据 ----------
    function exportUsers() {
        const users = getUsers();
        const blob = new Blob([JSON.stringify(users, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'ws_accounts_backup.json';
        a.click();
        URL.revokeObjectURL(url);
    }

    // ---------- 导入账户数据 ----------
    function importUsers(file) {
        const reader = new FileReader();
        reader.onload = function(e) {
            try {
                const imported = JSON.parse(e.target.result);
                if (typeof imported !== 'object' || Array.isArray(imported)) {
                    throw new Error('无效格式');
                }
                const current = getUsers();
                // 合并：导入的数据会覆盖同名用户
                const merged = { ...current, ...imported };
                saveUsers(merged);
                showToast('账户数据导入成功！');
                renderUserList();
            } catch(err) {
                showToast('导入失败：' + err.message);
            }
        };
        reader.readAsText(file);
    }

    // ---------- 显示管理按钮（在导航栏或合适位置） ----------
    window.showAdminButton = function() {
        // 在游戏按钮容器中插入一个管理按钮（如果存在）
        const container = document.getElementById('gameButtonsContainer');
        if (!container) return;
        // 检查是否已存在
        if (document.getElementById('adminBtn')) return;
        const btn = document.createElement('button');
        btn.id = 'adminBtn';
        btn.className = 'btn';
        btn.textContent = '👑 管理面板';
        btn.style.background = '#8e44ad';
        btn.style.borderColor = '#c39bd3';
        btn.style.color = 'white';
        btn.onclick = function() {
            const panel = createAdminPanel();
            panel.style.display = 'block';
            renderUserList();
        };
        // 追加到游戏按钮容器末尾
        container.appendChild(btn);
    };

    // ---------- 在页面加载后检查权限并显示按钮 ----------
    document.addEventListener('DOMContentLoaded', function() {
        const user = window.getCurrentUser();
        if (user && user.role === 'admin') {
            // 如果已经登录且是管理员，显示管理按钮
            setTimeout(() => {
                if (typeof window.showAdminButton === 'function') {
                    window.showAdminButton();
                }
            }, 100);
        }
    });
})();