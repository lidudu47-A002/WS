# white square —— 0.0.06-A0.6

纯前端 Canvas 2D 游戏工程：原生 HTML + Canvas + 原生 JS，无框架、无构建工具、无第三方依赖，浏览器直接打开即可运行。

版本号唯一来源：`公用文件\js\version.js`（`VERSION` / `BUILD`），页面页脚由 `[data-ws-version]` 占位注入，详见下文「四、版本机制」。

---

## 一、入口页

| 入口 | 路径 | 说明 |
| --- | --- | --- |
| 游戏总入口（推荐） | `white square.html` | 玩家唯一起点：游客模式 / 去登录 |
| 启动器 | `主页\index.html` | 带 auth / admin 的账号与后台页，非游戏运行必需 |
| 场景入口 | `Black room\Black room.html`、`prison\prison.html`、`forest\` 下同名页 | 由总入口或启动器跳入；页面本身只是 31 行外壳，只声明 `WS_SCENE_ID` 与内联场景配置 |
| 教程 / 新手关 | `tutorial\` | 独立页面与脚本，与主引擎不共用循环 |

BOSS 战不走上述单页引擎链，是另一套独立子系统，入口与跳转契约见 `公用文件\boss-battle\README.md`。

## 二、目录职责

| 路径 | 职责 |
| --- | --- |
| `white square.html` | 游戏总入口页（游客模式 / 登录跳转 / 页脚版本） |
| `主页\` | 启动器，含 auth / admin 逻辑 |
| `Black room\`、`prison\`、`forest\` | 各场景入口页与专属素材；场景页只做外壳，逻辑统一在主引擎 |
| `tutorial\` | 教程 / 新手关页面与脚本 |
| `公用文件\js\` | 主引擎脚本；`script-manifest.js` 以清单声明 34 个脚本及加载顺序（含 `{scene}` / `{core}` 占位符），`scene-boot.js` 按清单注入；其中 `ws-log.js` 为统一日志封装（见「七、日志输出」） |
| `公用文件\js\scene-core\` | 主循环、渲染、命令、面板、场景收口（`scene-finalize.js` 统一读取 `WS_SCENE_CONFIG`） |
| `公用文件\图片\`、`公用文件\音乐\` | 图片与音频资源；同名素材只保留一份，统一收敛到此处 |
| `公用文件\boss-battle\` | 独立 BOSS 战子系统（等距渲染，自带 `js\` 引擎与 `assets\`），与主引擎边界见其 `README.md` |
| `tools\` | 校验与打包脚本：`check-syntax.js`、`check-assets.js`、`pack-release.ps1`、`pack-excludes.txt` |
| `tools\tests\` | 自检页（`__verify_blackroom.html`、`__verify_prison.html`），用浏览器打开做无头断言，不属于游戏运行部分 |
| `_archive\` | 未接入场景的实验代码（`untethered\physics-light.js`），只归档、不改内容、不删除 |
| `temp\`、`output\` | 本地中间产物与打包输出；已被 `.gitignore` 排除且不进发布包，不提交 |

## 三、运行方式

1. 直接双击 `white square.html` 用浏览器打开（`file://` 可运行）。
2. 若浏览器对本地资源有安全限制，用任意静态服务器从工程根目录启动，例如：

   ```
   npx serve .
   python -m http.server 8000
   ```

   然后访问 `http://localhost:8000/white%20square.html`（路径含空格，需 encodeURI）。

## 四、版本机制

- 唯一版本源：`公用文件\js\version.js` 中的 `VERSION` 与 `BUILD`，改版本只改这一处。
- 页面显示：HTML 里写 `<div class="footer" data-ws-version></div>`（空占位），并确保已引入 `公用文件\js\version.js`；脚本会遍历所有 `[data-ws-version]` 节点填充为 `v` + 版本号。**禁止在 HTML 中硬编码版本号。**
- 发布包名：`tools\pack-release.ps1` 用正则从 `version.js` 提取 `VERSION` 生成 `output\ws_<版本>_release.zip`，脚本内不留版本常量。
- `package.json` 故意不含 `version` 字段：避免出现第二份会漂移的版本号，`npm run` 只用到其中的脚本声明。

## 五、命令

| 命令 | 等价直接执行 | 作用 |
| --- | --- | --- |
| `npm run check:syntax` | `node tools/check-syntax.js` | 用 `vm.Script` 逐个校验全部 `.js` 语法，失败即非零退出 |
| `npm run check:assets` | `node tools/check-assets.js` | 扫描 JS / HTML 中引用的图片、音频、CSS，输出「共 X 条，缺失 Y 条」 |
| `npm run check:deps` | `node tools/check-deps.js` | 正则抽取各文件顶层函数定义与调用，输出「被调用但未定义」与「命名空间成员未导出」清单，问题数为 0 即通过 |
| `npm run check` | 上述三条依次执行 | 一次跑完语法 + 资源 + 依赖，改完代码后的推荐入口 |
| `npm run pack` | `powershell -NoProfile -ExecutionPolicy Bypass -File tools/pack-release.ps1` | 按排除表打发布包，并在打包后自检包内是否混入开发资产 |

排除规则集中写在 `tools\pack-excludes.txt`（`[dirs]` / `[names]` / `[patterns]` 三节），新增一类开发资产只改该文件，不必改脚本；打包后自检也从同一份规则派生，包内若出现被排除的开发资产会列出并 `exit 1`。

改完代码的固定动作：改 JS 跑 `check:syntax`，改资源引用跑 `check:assets`，两者全绿再发版 `pack`。

## 六、命名与代码约定

- 新增目录与文件：**小写英文 + 连字符**，例如 `boss-battle`、`shop-panel.js`、`hud-template.js`；不新增含空格、含全角符号的路径。
- 历史命名不再改动：`Black room`、`公用文件`、`主页` 等含空格或中文的路径一旦改名会破坏存档场景键、`script-manifest.js` 顺序与外部链接，保持原样；凡是含空格 / 中文的路径在 URL 传递时必须 `encodeURI`。
- 代码风格以 `.prettierrc` 为准：4 空格缩进、单引号、语句结尾分号、行宽上限 140、行尾 `LF`（存量 CRLF 文件在下次编辑时顺带统一）。
- 文本文件编码 UTF-8 无 BOM，HTML 保持 `<meta charset="UTF-8">`。
- 脚本加载顺序以 `script-manifest.js` 为准，新增脚本必须同时登记进清单，不要直接在 HTML 里追加 `<script>`。
- 存档键统一走 `storage-keys.js`，存档结构变更必须经 `game-state.js` 的 `migrateSave` 迁移，不允许绕过。
- 自检页、备份文件、日志、历史发布包一律不进业务目录：自检页放 `tools\tests\`，其余由 `.gitignore` 与打包排除表拦截。
- 调试输出统一走 `ws-log.js` 的 `wsLog`，不新增裸 `console.log` / `console.info` / `console.debug`；明确的错误与告警继续用 `console.warn` / `console.error`，保持原有级别语义（见「七、日志输出」）。

## 七、日志输出（开发 / 生产）

统一出口为 `公用文件\js\ws-log.js`，挂载 `window.wsLog`（别名 `window.WS_LOG`）；**不覆盖 `window.console`**，原生 `console.*` 仍可直接调用，两侧并存。

| 调用 | 等价原生 | 开发模式 | 生产模式 |
| --- | --- | --- | --- |
| `wsLog(...)` | `console.log(...)` | 输出 | 静默 |
| `wsLog.debug(...)` | `console.debug(...)` | 输出 | 静默 |
| `wsLog.info(...)` | `console.info(...)` | 输出 | 静默 |
| `wsLog.warn(...)` | `console.warn(...)` | 输出 | 输出 |
| `wsLog.error(...)` | `console.error(...)` | 输出 | 输出 |

参数原样透传给原生 `console`，不加前缀、不改文案，替换前后日志内容一致。

模式判定优先级（高 → 低）：

1. URL 参数：`?wslog=dev` 强制开发 / `?wslog=prod` 强制生产，兼容 `?wslog=1|on|debug`、`?wslog=0|off` 与既有 `?debug=1`、`?dev=1`。
2. 全局开关：`window.WS_LOG_MODE = 'dev'`（可在引入 `ws-log.js` 之前预设）。
3. 持久化：`localStorage['ws_log_mode']`，由 `WS_LOG.setMode()` 写入，刷新后仍生效。
4. 自动判定：`file://`、`localhost`、`127.0.0.1`、`[::1]` 视为开发；其余 http(s) 域名视为生产。

临时开启调试（定位线上问题）：

- 地址栏加 `?wslog=dev`，刷新即全量输出。
- 控制台执行 `WS_LOG.setMode('dev')`：立即生效并写入 `localStorage`，后续刷新仍为开发模式。
- 控制台执行 `WS_LOG.setDebug(true)`：仅本次会话生效，刷新即恢复，不写持久化。

关回生产：`?wslog=prod`、`WS_LOG.setMode('prod')` 或 `WS_LOG.setDebug(false)`；彻底清除持久化开关用 `localStorage.removeItem('ws_log_mode')`。

状态与逃生：`WS_LOG.mode()` 返回 `'dev'` / `'prod'`；`WS_LOG.isDebug()` 用于包住整段较重调试代码；`WS_LOG.native` 指向原生 `console`，排查期可临时绕过封装。

加载顺序：`ws-log.js` 必须在使用 `wsLog` 的模块之前加载。走场景清单的页面由 `script-manifest.js` 保证顺序（`ws-log.js` 位于 `storage-keys.js` 之后、`audio-lazy.js` / `toast.js` / `console-ui.js` / `console-hijack.js` / `command-system.js` / `scene-core\game-state.js` 之前）；不走清单的独立页面（`主页\index.html`、`公用文件\boss-battle\black room\index.html`、`公用文件\boss-battle\prison\index.html`、`tools\tests\__verify_*.html`）已在 `toast.js` 之前手工引入 `ws-log.js`，新增同类页面时须照此手工按序引入。
