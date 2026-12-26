// ========== storage-safe.js ==========
// localStorage 安全封装（优化清单 4.7）。
// 背景：隐私模式、配额写满、部分 WebView 环境中，localStorage.setItem 会抛
//       QuotaExceededError；甚至访问 window.localStorage 本身就可能抛 SecurityError。
//       原实现遍布全工程的裸调用一旦抛出，会中断存档流程，甚至让整页脚本停止。
// 策略：内部全量 try/catch；写入失败自动降级到内存存储，并且只告警一次；
//       读取时内存优先（本页降级写入的最新值），未命中再回退真实 localStorage。
// 兼容（重要）：本文件只做"透明代理"，不改任何业务约定——
//   · 键名原样透传，不加工、不前缀化；
//   · 值一律按原生语义转成字符串保存（与 setItem 的内部行为一致）；
//   · wsSafeGet 在键不存在时同样返回 null，故调用点原有的 `|| '默认值'` 逻辑无需改动；
//   · 序列化格式仍由调用点自行 JSON.stringify / JSON.parse，本文件不做二次包装；
//   · 新增返回值 wsSafeSet / wsSafeRemove 返回 boolean（true = 真正落到 localStorage，
//     false = 已降级到内存），仅供可选诊断，既有调用点均未使用返回值。
// 因此磁盘上的存档键名与内容格式与改造前完全一致，旧存档可直接读取。
// 加载顺序：必须早于 storage-keys.js —— 后者在加载末尾会立即执行 migrateLegacy()。

(function (global) {
    'use strict';

    var memoryStore = Object.create(null);   // 降级存储：写失败过的键在此保留
    var degraded = Object.create(null);      // 已降级的键（后续写直接进内存）
    var warned = false;                      // 全局只告警一次
    var jsonWarned = false;                  // JSON 解析失败也只告警一次
    var storageBroken = false;               // localStorage 完全不可用（访问即抛错）

    function warnOnce(err, key, op) {
        if (warned) return;
        warned = true;
        if (typeof console === 'undefined' || !console.warn) return;
        var detail = (err && err.name)
            ? err.name + ': ' + (err.message || '')
            : String(err || 'storage unavailable');
        console.warn('[storage-safe] localStorage ' + op + '失败'
            + (key ? '（键：' + key + '）' : '')
            + '，已自动降级到内存存储（仅当前页面有效），本次会话不再重复告警。原因：' + detail);
    }

    function resolveLocalStorage() {
        if (storageBroken) return null;
        try {
            var ls = global.localStorage;
            if (!ls) {
                storageBroken = true;
                warnOnce(null, null, '访问');    // 环境根本未提供 localStorage（部分 WebView）：同样降级并只告警一次
                return null;
            }
            return ls;
        } catch (e) {
            storageBroken = true;
            warnOnce(e, null, '访问');
            return null;
        }
    }

    function normalizeKey(key) {
        return String(key);
    }

    // 与原生 setItem 一致：非字符串先转字符串（对象会得到 "[object Object]"，与改造前同）
    function normalizeValue(value) {
        return typeof value === 'string' ? value : String(value);
    }

    function hasMemory(key) {
        return Object.prototype.hasOwnProperty.call(memoryStore, key);
    }

    // 读取：内存优先，其次真实 localStorage。不存在返回 null（同 getItem）。
    function wsSafeGet(key) {
        var k = normalizeKey(key);
        if (hasMemory(k)) return memoryStore[k];
        var ls = resolveLocalStorage();
        if (!ls) return null;
        try {
            var v = ls.getItem(k);
            return (v === undefined) ? null : v;
        } catch (e) {
            warnOnce(e, k, '读取');
            return null;
        }
    }

    // 写入：优先真实 localStorage；失败则落内存并只告警一次。
    function wsSafeSet(key, value) {
        var k = normalizeKey(key);
        var v = normalizeValue(value);
        var ls = resolveLocalStorage();
        if (ls) {
            try {
                ls.setItem(k, v);
                // 之前降级过但此刻已可写，把内存副本撤掉，避免长期遮盖真实存储
                delete degraded[k];
                if (hasMemory(k)) delete memoryStore[k];
                return true;
            } catch (e) {
                warnOnce(e, k, '写入');
            }
        }
        degraded[k] = true;
        memoryStore[k] = v;
        return false;
    }

    // 删除：内存与真实存储一并清理（幂等，键不存在也不报错）
    function wsSafeRemove(key) {
        var k = normalizeKey(key);
        if (hasMemory(k)) delete memoryStore[k];
        delete degraded[k];
        var ls = resolveLocalStorage();
        if (!ls) return false;
        try {
            ls.removeItem(k);
            return true;
        } catch (e) {
            warnOnce(e, k, '删除');
            return false;
        }
    }

    // 可选：JSON 读取封装，存档损坏时不抛错，直接回落默认值
    function wsSafeGetJSON(key, fallback) {
        var hasFallback = arguments.length > 1;
        var raw = wsSafeGet(key);
        if (raw === null || raw === undefined || raw === '') {
            return hasFallback ? fallback : null;
        }
        try {
            var parsed = JSON.parse(raw);
            if (parsed === undefined) return hasFallback ? fallback : null;
            return parsed;
        } catch (e) {
            if (!jsonWarned && typeof console !== 'undefined' && console.warn) {
                jsonWarned = true;
                console.warn('[storage-safe] 键 ' + key + ' 的内容不是合法 JSON，已回落默认值（本次会话不再重复告警）');
            }
            return hasFallback ? fallback : null;
        }
    }

    // 可选：JSON 写入封装（内部仍是 JSON.stringify，格式与改造前一致）
    function wsSafeSetJSON(key, value) {
        return wsSafeSet(key, JSON.stringify(value));
    }

    // 可选：诊断用——当前是否仍在使用真实 localStorage（已降级到内存时返回 false）
    function wsSafeAvailable() {
        if (storageBroken) return false;
        for (var k in degraded) {
            if (Object.prototype.hasOwnProperty.call(degraded, k)) return false;
        }
        return resolveLocalStorage() !== null;
    }

    global.wsSafeGet = wsSafeGet;
    global.wsSafeSet = wsSafeSet;
    global.wsSafeRemove = wsSafeRemove;
    global.wsSafeGetJSON = wsSafeGetJSON;
    global.wsSafeSetJSON = wsSafeSetJSON;
    global.wsSafeAvailable = wsSafeAvailable;
    global.WS_STORAGE_SAFE = {
        get: wsSafeGet,
        set: wsSafeSet,
        remove: wsSafeRemove,
        getJSON: wsSafeGetJSON,
        setJSON: wsSafeSetJSON,
        available: wsSafeAvailable
    };
})(window);
