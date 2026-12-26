// ---------- 统一日志封装 (ws-log.js) ----------
// 优化清单第 5.3 条：console 输出未区分环境。此前全工程 console.* 调用全部无环境判断，
// 上线后调试日志与正式日志混在一起，控制台噪声无法按构建形态收敛。
//
// 本模块只做一件事：给调试输出一个统一出口，并按「开发 / 生产」两种模式过滤。
//   · 开发模式(dev) ：debug / log / info / warn / error 全部输出（等同原有行为）
//   · 生产模式(prod)：仅输出 warn / error，调试输出静默
//
// 模式判定优先级（前者覆盖后者）：
//   1. URL 参数：?wslog=dev|debug|1|on 强制开发；?wslog=prod|0|off 强制生产
//               兼容既有 ?debug=1 / ?dev=1（等价 ?wslog=dev）
//   2. 全局开关：window.WS_LOG_MODE = 'dev' | 'prod'（可在引入本文件前预设）
//   3. 持久化：localStorage['ws_log_mode']（由 WS_LOG.setMode 写入，刷新后仍生效）
//   4. 自动判定：file:// 或 localhost / 127.0.0.1 / [::1] 视为开发，其余 http(s) 视为生产
//
// 临时开启调试（不改文件、不刷新）：控制台执行 WS_LOG.setMode('dev') 或 window.WS_LOG_DEBUG = true
//
// 约定：
//   · 本模块不覆盖 window.console，原生 console.* 仍可直接使用（保留兼容），
//     仅在需要区分环境的位置改用 wsLog / wsLog.debug / wsLog.info；
//   · warn / error 语义不变，明确错误与告警继续用 console.warn / console.error；
//   · 输出内容原样透传，不加前缀、不改参数，替换前后日志文本一致。

var WS_LOG_DEV = 'dev';
var WS_LOG_PROD = 'prod';
var WS_LOG_STORAGE_KEY = 'ws_log_mode';

/* ---------- 模式归一化：把各种写法收敛为 dev / prod ---------- */
function wsLogNormalizeMode(value) {
    if (value === null || value === undefined) return null;
    var v = String(value).toLowerCase();
    if (v === 'dev' || v === 'debug' || v === '1' || v === 'on' || v === 'true') return WS_LOG_DEV;
    if (v === 'prod' || v === 'production' || v === '0' || v === 'off' || v === 'false') return WS_LOG_PROD;
    return null;
}

/* ---------- 来源一：URL 参数 ---------- */
function wsLogReadUrlMode() {
    try {
        var search = String(window.location.search || '');
        var m = /[?&]wslog=([^&]*)/i.exec(search);
        if (m) {
            var byParam = wsLogNormalizeMode(decodeURIComponent(m[1]));
            if (byParam) return byParam;
        }
        if (/[?&](debug|dev)=1(&|$)/i.test(search)) return WS_LOG_DEV;
    } catch (e) { /* 无 location 或解码失败时交给下一优先级 */ }
    return null;
}

/* ---------- 来源三：持久化开关（storage-safe 未加载时降级为原生） ---------- */
function wsLogReadStoredMode() {
    var raw = null;
    try {
        if (typeof wsSafeGet === 'function') raw = wsSafeGet(WS_LOG_STORAGE_KEY);
        else if (window.localStorage) raw = window.localStorage.getItem(WS_LOG_STORAGE_KEY);
    } catch (e) { /* 隐私模式或配额异常：忽略持久化开关 */ }
    return wsLogNormalizeMode(raw);
}

/* ---------- 来源四：按运行位置自动判定 ---------- */
function wsLogAutoMode() {
    try {
        var protocol = window.location.protocol;
        var host = String(window.location.hostname || '').toLowerCase();
        if (protocol === 'file:' || !host) return WS_LOG_DEV;
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return WS_LOG_DEV;
        return WS_LOG_PROD;
    } catch (e) {
        // 无法判定运行位置时保持开发行为，宁可多输出也不丢调试信息
        return WS_LOG_DEV;
    }
}

/* ---------- 计算当前模式 ---------- */
function wsLogDetectMode() {
    var byUrl = wsLogReadUrlMode();
    if (byUrl) return byUrl;
    var byGlobal = wsLogNormalizeMode(window.WS_LOG_MODE);
    if (byGlobal) return byGlobal;
    var byStore = wsLogReadStoredMode();
    if (byStore) return byStore;
    return wsLogAutoMode();
}

var WS_LOG_CURRENT = wsLogDetectMode();

/* ---------- 级别过滤 ---------- */
function wsLogIsProdOnlyLevel(level) {
    return level === 'warn' || level === 'error';
}

function wsLogEnabledFor(level) {
    // 全局布尔开关优先级最高：true 强制全开，false 强制只剩错误与告警
    if (window.WS_LOG_DEBUG === true) return true;
    if (window.WS_LOG_DEBUG === false) return wsLogIsProdOnlyLevel(level);
    if (WS_LOG_CURRENT === WS_LOG_DEV) return true;
    return wsLogIsProdOnlyLevel(level);
}

/* ---------- 输出：始终调用原生 console，不接管 window.console ---------- */
function wsLogEmit(level, args) {
    if (!wsLogEnabledFor(level)) return;
    var host = window.console;
    if (!host) return;
    var fn = typeof host[level] === 'function' ? host[level] : (typeof host.log === 'function' ? host.log : null);
    if (!fn) return;
    try {
        fn.apply(host, args);
    } catch (e) {
        // 部分 WebView / 老内核下 console 方法不可调用：静默降级，绝不因日志抛错影响游戏
    }
}

/* ---------- 对外入口 ---------- */
// 通用调试输出：wsLog(a, b, c) 等价原 console.log(a, b, c)
function wsLog() {
    wsLogEmit('log', Array.prototype.slice.call(arguments));
}

// 分级输出：语义与 console.debug / info / warn / error 一一对应
wsLog.debug = function () { wsLogEmit('debug', Array.prototype.slice.call(arguments)); };
wsLog.info = function () { wsLogEmit('info', Array.prototype.slice.call(arguments)); };
wsLog.warn = function () { wsLogEmit('warn', Array.prototype.slice.call(arguments)); };
wsLog.error = function () { wsLogEmit('error', Array.prototype.slice.call(arguments)); };

// 当前模式（'dev' / 'prod'）
wsLog.mode = function () { return WS_LOG_CURRENT; };
// 是否处于开发模式（用于包住整段较重的调试代码）
wsLog.isDebug = function () { return wsLogEnabledFor('debug'); };
// 切换模式并持久化，刷新后仍生效；返回切换后的模式
// 切模式会清掉 setDebug 留下的临时布尔覆盖，避免 setDebug(false) 之后 setMode('dev') 不生效
wsLog.setMode = function (mode) {
    var next = wsLogNormalizeMode(mode);
    if (!next) return WS_LOG_CURRENT;
    WS_LOG_CURRENT = next;
    try { delete window.WS_LOG_DEBUG; } catch (e) { window.WS_LOG_DEBUG = null; }
    try {
        if (typeof wsSafeSet === 'function') wsSafeSet(WS_LOG_STORAGE_KEY, next);
        else if (window.localStorage) window.localStorage.setItem(WS_LOG_STORAGE_KEY, next);
    } catch (e) { /* 持久化失败不影响本次会话内生效 */ }
    return WS_LOG_CURRENT;
};
// 临时开启 / 关闭调试输出（不写 localStorage，刷新即恢复）
wsLog.setDebug = function (on) {
    window.WS_LOG_DEBUG = !!on;
    return wsLogEnabledFor('debug');
};
// 原生 console 引用，便于排查期临时绕过封装
wsLog.native = window.console;

window.wsLog = wsLog;
window.WS_LOG = wsLog;
