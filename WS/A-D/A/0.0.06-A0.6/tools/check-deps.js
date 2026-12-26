// 优化清单 3.3 配套：跨文件依赖检查（node tools/check-deps.js）
//
// 背景：26 个脚本由 script-manifest.js 以 document.write 顺序注入，跨文件函数
// 互相直接引用，可用性全靠 manifest 的排列顺序保证；game-loop.js 末尾的
// wsDependencyCheck() 只硬编码检查了 7 项。本脚本用正则静态抽取各文件的
// 顶层函数定义与调用点，输出"被调用但未定义"的清单，作为 manifest 漏改的
// 早期报警。
//
// 判定口径（静态近似，不做作用域求值）：
//   1. 定义来源：顶层 function 声明、顶层 var/let/const 函数表达式或箭头函数、
//      window.X = function 形式的挂载；
//   2. 局部符号：本文件内任意缩进的 function 声明、var/let/const 声明、形参、
//      catch 形参，命中即视为"本文件已定义/已绑定"，不再跨文件匹配；
//   3. 内建与浏览器全局（BUILTIN）整体跳过；
//   4. 命名空间：window.NS = { ... } 的成员集合，配合 var T = window.NS 的
//      别名，检查 NS.member(...) 的成员是否真的导出。
//
// 退出码：0 表示无问题；非 0 表示存在"被调用但未定义"或"命名空间成员未导出"。
// 用法：node tools/check-deps.js [--verbose] [--root <目录>]

const fs = require('fs');
const path = require('path');

const ROOT_ARG = (() => {
    const i = process.argv.indexOf('--root');
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();
const ROOT = ROOT_ARG ? path.resolve(ROOT_ARG) : path.resolve(__dirname, '..');
// tools 自身是 Node 端脚本（require 风格），_archive 是未接入场景的归档实验代码，
// output 是发布产物目录，均不参与浏览器端依赖检查。
const SKIP_DIRS = new Set(['node_modules', '.git', '.vscode', '.idea', 'tools', '_archive', 'output', 'temp']);
const VERBOSE = process.argv.indexOf('--verbose') !== -1;

// 内建对象、浏览器全局与语言关键字：既不是跨文件依赖，也无需定义
const BUILTIN = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'function', 'new', 'delete',
    'void', 'do', 'else', 'in', 'instanceof', 'with', 'yield', 'await', 'super', 'this',
    'class', 'import', 'export', 'throw', 'try', 'finally', 'case', 'default', 'break',
    'continue', 'debugger', 'var', 'let', 'const', 'of', 'async', 'static', 'extends',
    'Array', 'ArrayBuffer', 'Boolean', 'DataView', 'Date', 'Error', 'EvalError', 'Float32Array',
    'Float64Array', 'Function', 'Int8Array', 'Int16Array', 'Int32Array', 'Intl', 'JSON', 'Map',
    'Math', 'Number', 'Object', 'Promise', 'Proxy', 'RangeError', 'ReferenceError', 'Reflect',
    'RegExp', 'Set', 'String', 'Symbol', 'SyntaxError', 'TypeError', 'URIError', 'Uint8Array',
    'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'WeakMap', 'WeakSet', 'BigInt',
    'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURI', 'encodeURIComponent',
    'decodeURI', 'decodeURIComponent', 'escape', 'unescape', 'eval', 'require',
    'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'queueMicrotask',
    'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback',
    'alert', 'confirm', 'prompt', 'console', 'fetch', 'open', 'close', 'postMessage',
    'document', 'window', 'navigator', 'location', 'history', 'screen', 'performance',
    'localStorage', 'sessionStorage', 'indexedDB', 'Audio', 'Image', 'Worker', 'Blob',
    'File', 'FileReader', 'FormData', 'XMLHttpRequest', 'WebSocket', 'Notification',
    'MutationObserver', 'IntersectionObserver', 'ResizeObserver', 'PerformanceObserver',
    'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'TouchEvent', 'PointerEvent',
    'EventTarget', 'getComputedStyle', 'matchMedia', 'createImageBitmap', 'URL',
    'URLSearchParams', 'TextEncoder', 'TextDecoder', 'btoa', 'atob',
    'AudioContext', 'webkitAudioContext', 'OffscreenCanvas', 'ImageData',
    'structuredClone', 'String', 'Number'
]);

/* ---------- 工具：剥离注释与字符串字面量内容 ----------
 * 保留代码骨架与行号：注释与字符串内容一律替换为空格，只留下引号本身。
 * 为什么要处理字符串：CSS 内联样式里大量出现 calc()/min()/env()/rgba()，
 * 若原样保留会被误判为函数调用。
 * 为什么要处理正则字面量：工程里存在 replace(/"/g, ...) 一类写法，其中的引号
 * 若不识别会让状态机误入字符串，把后续整段代码吞掉。
 */
function isRegexStart(prev) {
    if (!prev) return true;
    return '([{,;:=!&|?+-*%^~<>'.indexOf(prev) !== -1;
}

function stripComments(src) {
    let out = '';
    let i = 0;
    const n = src.length;
    let state = 'code'; // code | line | block | sq | dq | tpl | regex | regexClass
    let prev = '';
    while (i < n) {
        const c = src[i];
        const d = src[i + 1];
        if (state === 'code') {
            if (c === '/' && d === '/') { state = 'line'; out += '  '; i += 2; continue; }
            if (c === '/' && d === '*') { state = 'block'; out += '  '; i += 2; continue; }
            if (c === "'") { state = 'sq'; out += c; i++; continue; }
            if (c === '"') { state = 'dq'; out += c; i++; continue; }
            if (c === '`') { state = 'tpl'; out += c; i++; continue; }
            if (c === '/' && isRegexStart(prev)) { state = 'regex'; out += ' '; i++; continue; }
            if (!/\s/.test(c)) prev = c;
            out += c; i++; continue;
        }
        if (state === 'line') {
            if (c === '\n') { state = 'code'; out += c; i++; continue; }
            out += ' '; i++; continue;
        }
        if (state === 'block') {
            if (c === '*' && d === '/') { state = 'code'; out += '  '; i += 2; continue; }
            out += (c === '\n' ? '\n' : ' '); i++; continue;
        }
        if (state === 'regex') {
            if (c === '\\') { out += '  '; i += 2; continue; }
            if (c === '[') { state = 'regexClass'; out += ' '; i++; continue; }
            if (c === '/') { state = 'code'; out += ' '; i++; prev = '/'; continue; }
            if (c === '\n') { state = 'code'; out += '\n'; i++; continue; }
            out += ' '; i++; continue;
        }
        if (state === 'regexClass') {
            if (c === '\\') { out += '  '; i += 2; continue; }
            if (c === ']') { state = 'regex'; out += ' '; i++; continue; }
            out += (c === '\n' ? '\n' : ' '); i++; continue;
        }
        // 字符串 / 模板串内部：内容整体置空，只保留引号与换行
        if (c === '\\') { out += '  '; i += 2; continue; }
        if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') || (state === 'tpl' && c === '`')) {
            state = 'code'; out += c; i++; prev = c; continue;
        }
        out += (c === '\n' ? '\n' : ' '); i++; continue;
    }
    return out;
}

function lineOf(code, index) {
    let line = 1;
    for (let i = 0; i < index && i < code.length; i++) if (code[i] === '\n') line++;
    return line;
}

/* ---------- 工具：收集文件 ---------- */
function collect(dir, acc) {
    for (const name of fs.readdirSync(dir)) {
        if (SKIP_DIRS.has(name)) continue;
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        if (st.isDirectory()) collect(full, acc);
        else if (name.endsWith('.js')) acc.push(full);
    }
    return acc;
}

/* ---------- 工具：括号配对，取对象字面量体 ---------- */
function objectBody(code, startIndex) {
    let depth = 0;
    for (let i = startIndex; i < code.length; i++) {
        const c = code[i];
        if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) return code.slice(startIndex + 1, i);
        }
    }
    return '';
}

/* ---------- 抽取 ---------- */
const RE_FN_TOP = /^[ \t]{0,4}function\s+([A-Za-z_$][\w$]*)\s*\(/gm;
const RE_FN_ANY = /function\s+([A-Za-z_$][\w$]*)\s*\(/g;
const RE_ASSIGN_FN = /^[ \t]{0,4}(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/gm;
const RE_ASSIGN_ANY = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=/g;
const RE_ASSIGN_MORE = /,\s*([A-Za-z_$][\w$]*)\s*=/g;
const RE_CATCH = /catch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g;
const RE_CLASS = /^[ \t]{0,4}class\s+([A-Za-z_$][\w$]*)/gm;
// 对象方法简写：{ drawBoss() { ... } } / , melee() { ... }
const RE_METHOD = /(?:^|[{,;])\s*([A-Za-z_$][\w$]*)\s*\([^()]*\)\s*\{/gm;
// 对象访问器：{ get isPlaying() { ... } }
const RE_ACCESSOR = /(?:^|[{,;])\s*(?:get|set)\s+([A-Za-z_$][\w$]*)\s*\(/gm;
const RE_WIN_FN = /window\.([A-Za-z_$][\w$]*)\s*=\s*(?:function\b|\([^()]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/g;
const RE_WIN_NS = /window\.([A-Za-z_$][\w$]*)\s*=\s*\{/g;
const RE_ALIAS = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*window\.([A-Za-z_$][\w$]*)/g;
const RE_CALL = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
const RE_NS_CALL = /([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*\(/g;
const RE_PARAMS_FN = /function\s*[A-Za-z_$\w]*\s*\(([^)]*)\)/g;
const RE_PARAMS_ARROW = /\(([^()]*)\)\s*=>/g;
const RE_PARAMS_SINGLE = /([A-Za-z_$][\w$]*)\s*=>/g;

function addParamNames(raw, set) {
    if (!raw) return;
    for (const part of raw.split(',')) {
        const name = part.replace(/=.*$/s, '').replace(/[{}[\].]/g, ' ').trim();
        if (!name) continue;
        for (const token of name.split(/\s+/)) {
            if (/^[A-Za-z_$][\w$]*$/.test(token)) set.add(token);
        }
    }
}

function main() {
    const files = collect(ROOT, []).sort();
    const sources = new Map();   // full -> { rel, code, local, calls: [{name, line}] }
    const globalDefs = new Map(); // name -> [rel]
    const nsExports = new Map();  // NS -> Set(member)
    const aliases = new Map();    // 别名 -> NS（按文件记录在 local 里另存）

    for (const full of files) {
        const rel = path.relative(ROOT, full);
        const code = stripComments(fs.readFileSync(full, 'utf8'));
        const local = new Set();

        // 局部符号
        let m;
        RE_FN_ANY.lastIndex = 0;
        while ((m = RE_FN_ANY.exec(code))) local.add(m[1]);
        RE_ASSIGN_ANY.lastIndex = 0;
        while ((m = RE_ASSIGN_ANY.exec(code))) local.add(m[1]);
        RE_ASSIGN_MORE.lastIndex = 0;
        while ((m = RE_ASSIGN_MORE.exec(code))) local.add(m[1]);
        RE_CATCH.lastIndex = 0;
        while ((m = RE_CATCH.exec(code))) local.add(m[1]);
        RE_CLASS.lastIndex = 0;
        while ((m = RE_CLASS.exec(code))) local.add(m[1]);
        RE_METHOD.lastIndex = 0;
        while ((m = RE_METHOD.exec(code))) local.add(m[1]);
        RE_ACCESSOR.lastIndex = 0;
        while ((m = RE_ACCESSOR.exec(code))) local.add(m[1]);
        RE_PARAMS_FN.lastIndex = 0;
        while ((m = RE_PARAMS_FN.exec(code))) addParamNames(m[1], local);
        RE_PARAMS_ARROW.lastIndex = 0;
        while ((m = RE_PARAMS_ARROW.exec(code))) addParamNames(m[1], local);
        RE_PARAMS_SINGLE.lastIndex = 0;
        while ((m = RE_PARAMS_SINGLE.exec(code))) local.add(m[1]);

        // 顶层定义 → 全局可用符号
        const defs = [];
        RE_FN_TOP.lastIndex = 0;
        while ((m = RE_FN_TOP.exec(code))) defs.push(m[1]);
        RE_ASSIGN_FN.lastIndex = 0;
        while ((m = RE_ASSIGN_FN.exec(code))) defs.push(m[1]);
        RE_WIN_FN.lastIndex = 0;
        while ((m = RE_WIN_FN.exec(code))) defs.push(m[1]);
        RE_CLASS.lastIndex = 0;
        while ((m = RE_CLASS.exec(code))) defs.push(m[1]);
        for (const name of defs) {
            if (!globalDefs.has(name)) globalDefs.set(name, []);
            globalDefs.get(name).push(rel);
        }
        // 顶层 function 声明本身也是本文件局部符号（已在上面收集，这里补齐 window 挂载）
        RE_WIN_FN.lastIndex = 0;
        while ((m = RE_WIN_FN.exec(code))) local.add(m[1]);

        // 命名空间导出成员
        RE_WIN_NS.lastIndex = 0;
        while ((m = RE_WIN_NS.exec(code))) {
            const ns = m[1];
            const body = objectBody(code, code.indexOf('{', m.index));
            const set = nsExports.get(ns) || new Set();
            const keyRe = /(?:^|[{,])\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][\w$]*))\s*:/g;
            let km;
            while ((km = keyRe.exec(body))) set.add(km[1] || km[2] || km[3]);
            // ES6 简写属性：{ loadSettings, openSettingsPanel }
            const shortRe = /(?:^|[{,])\s*([A-Za-z_$][\w$]*)\s*(?=[,}\n]|$)/g;
            while ((km = shortRe.exec(body))) set.add(km[1]);
            // 对象方法简写与访问器：{ ok() { ... }, get isPlaying() { ... } }
            for (const methodRe of [RE_METHOD, RE_ACCESSOR]) {
                methodRe.lastIndex = 0;
                while ((km = methodRe.exec(body))) set.add(km[1]);
            }
            nsExports.set(ns, set);
        }

        // window.NS 别名（var T = window.WSTouch）
        const aliasMap = new Map();
        RE_ALIAS.lastIndex = 0;
        while ((m = RE_ALIAS.exec(code))) aliasMap.set(m[1], m[2]);
        aliases.set(rel, aliasMap);

        // 调用点
        const calls = [];
        RE_CALL.lastIndex = 0;
        while ((m = RE_CALL.exec(code))) {
            const name = m[1];
            if (BUILTIN.has(name)) continue;
            calls.push({ name, line: lineOf(code, m.index) });
        }

        sources.set(full, { rel, code, local, calls, aliasMap });
    }

    /* ---------- 判定 ---------- */
    const undefinedCalls = new Map();   // name -> [{rel, line}]
    const nsMissing = new Map();        // NS.member -> [{rel, line}]
    let crossFile = 0;
    const crossFileUsed = new Set();

    for (const info of sources.values()) {
        for (const call of info.calls) {
            const name = call.name;
            if (info.local.has(name)) continue;
            if (globalDefs.has(name)) {
                crossFile++;
                crossFileUsed.add(name);
                continue;
            }
            if (!undefinedCalls.has(name)) undefinedCalls.set(name, []);
            undefinedCalls.get(name).push({ rel: info.rel, line: call.line });
        }
        // 命名空间成员
        RE_NS_CALL.lastIndex = 0;
        let m;
        while ((m = RE_NS_CALL.exec(info.code))) {
            let ns = m[1];
            const member = m[2];
            if (info.aliasMap.has(ns)) ns = info.aliasMap.get(ns);
            const set = nsExports.get(ns);
            if (!set) continue;                  // 未知命名空间（非 window.NS 导出对象）不判定
            if (set.has(member)) continue;
            if (info.local.has(m[1])) continue;  // 本文件同名局部对象，不判定
            const key = ns + '.' + member;
            if (!nsMissing.has(key)) nsMissing.set(key, []);
            nsMissing.get(key).push({ rel: info.rel, line: lineOf(info.code, m.index) });
        }
    }

    /* ---------- 输出 ---------- */
    console.log('依赖检查开始：工程根 ' + ROOT);
    console.log('扫描 JS 文件 ' + files.length + ' 个，顶层定义 ' + globalDefs.size +
        ' 个，命名空间 ' + nsExports.size + ' 个（' +
        Array.from(nsExports.keys()).join(', ') + '）');

    if (VERBOSE) {
        console.log('扫描文件清单：\n  ' + files.map((f) => path.relative(ROOT, f)).join('\n  '));
        const top = Array.from(globalDefs.entries())
            .filter(([, arr]) => arr.length > 1)
            .map(([name, arr]) => name + ' ← ' + arr.join(' | '));
        if (top.length) console.log('重复定义的顶层符号：\n  ' + top.join('\n  '));
        console.log('跨文件已被定义的符号（' + crossFileUsed.size + ' 个）：' +
            Array.from(crossFileUsed).sort().join(', '));
    }

    let problems = 0;
    if (undefinedCalls.size) {
        console.error('\n[被调用但未定义] 共 ' + undefinedCalls.size + ' 个符号：');
        for (const [name, list] of Array.from(undefinedCalls.entries()).sort()) {
            problems += list.length;
            const where = list.slice(0, 4).map((x) => x.rel + ':' + x.line).join(', ');
            const more = list.length > 4 ? ' 等 ' + list.length + ' 处' : '';
            console.error('  - ' + name + '()  ← ' + where + more);
        }
    } else {
        console.log('\n[被调用但未定义] 无');
    }

    if (nsMissing.size) {
        console.error('\n[命名空间成员未导出] 共 ' + nsMissing.size + ' 项：');
        for (const [key, list] of Array.from(nsMissing.entries()).sort()) {
            problems += list.length;
            const where = list.slice(0, 4).map((x) => x.rel + ':' + x.line).join(', ');
            console.error('  - ' + key + '()  ← ' + where);
        }
    } else {
        console.log('[命名空间成员未导出] 无');
    }

    console.log('\n跨文件引用：已被定义 ' + crossFileUsed.size + ' 个符号 / ' + crossFile + ' 次调用' +
        (VERBOSE ? '' : '（明细加 --verbose 查看）'));
    console.log('依赖检查完成：问题 ' + problems + ' 处');
    process.exit(problems ? 1 : 0);
}

main();
