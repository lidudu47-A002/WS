# _archive\untethered —— 未接入场景脚本归档

本目录存放**未被任何页面或脚本加载**的孤立 JS（对照 X2 清单第 7 条）。
归档原则：**不删除、不改内容**，仅移出 `公用文件\js\`，避免被误认为是运行时依赖。

## 归档清单

| 文件 | 原位置 | 归档原因 |
|---|---|---|
| `physics-light.js` | `公用文件\js\physics-light.js` | 全工程无任何引用（HTML 的 `<script src>` 与 JS 的 `require/import` 均无命中），也不在 `公用文件\js\script-manifest.js` 的清单内。文件本身只是一个独立可选的物理/光照引擎（挂 `window.WSPhysics` / `window.WSLight`），从未被实例化，属于未完成接入的实验代码。 |

## 未归档项（经核验仍在用）

| 文件 | 结论 |
|---|---|
| `公用文件\js\hud-template.js` | **仍在使用**：`Black room\Black room.html:20`、`prison\prison.html:20` 均以 `<script src>` 引入（它负责注入 HUD 的 innerHTML 模板）。虽未列入 `script-manifest.js`，但属于页面级脚本，故保留原位不动。 |
| `公用文件\js\version.js` | **曾误判归档，已回迁原位**：它是活的版本号注入源（`window.WS_VERSION` / `WS_BUILD`，遍历 `[data-ws-version]` 写入页脚），根目录入口页 `white square.html:155` 就是它的消费点。归档会导致入口页版本显示依赖归档目录，属结构性错误。现已回迁 `公用文件\js\version.js`，`white square.html:156` 引用改回原路径，并登记进 `script-manifest.js`，后续审计不再判为孤儿。 |

## 恢复方法

1. 把对应文件从本目录复制回 `公用文件\js\`（原文件名不变，内容无需修改）。
2. 在需要使用的页面上按加载顺序补 `<script src>`：
   - `physics-light.js`：放在 `constants.js` 之后、`game-loop.js` 之前（它只挂构造器，不自动初始化，不接管已有循环，接入需自行 `new` 实例）。
   - `version.js` 不需要恢复步骤：已回迁 `公用文件\js\`，并由 `script-manifest.js` 与 `white square.html` 各自加载。
3. 若确认要作为正式依赖，请同时登记到 `公用文件\js\script-manifest.js` 的清单数组，避免下次审计再次判为孤儿脚本。

## 注意

- 本目录不在运行时加载链路内，`tools\check-syntax.js` 仍会对其中 JS 做语法检查。
- 归档不影响存档与版本号：实际显示版本仍由页面自带的 `data-ws-version` 文本兜底。
