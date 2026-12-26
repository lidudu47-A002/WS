---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 6068b4c518095d160361f8f4a0dc8946_23612508ef1d11f1961f525400f8a581
    ReservedCode1: jwOauCqG+HiuNWX5x0f03vFAVhHk0TIOTNUQPDZ9aVyxb1t4d3c0YrDJOSHSbFqbBancgycLfnKT3b8BEKA+fWkVMLN4dG3Vqws6LZs6Z+Hp5OmnANP/jB+IQzT0Ob3qW2+rOXGoW6s3TemQkwjWN3gn/AI1x8FU5kddSRIMyUgQCyWSWF3IT0efI2c=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 6068b4c518095d160361f8f4a0dc8946_23612508ef1d11f1961f525400f8a581
    ReservedCode2: jwOauCqG+HiuNWX5x0f03vFAVhHk0TIOTNUQPDZ9aVyxb1t4d3c0YrDJOSHSbFqbBancgycLfnKT3b8BEKA+fWkVMLN4dG3Vqws6LZs6Z+Hp5OmnANP/jB+IQzT0Ob3qW2+rOXGoW6s3TemQkwjWN3gn/AI1x8FU5kddSRIMyUgQCyWSWF3IT0efI2c=
---

# 公用文件 / boss-battle —— BOSS 战引擎说明

> 核对基准：`D:\IMA\WS\A-D\A版\0.0.05-A0.5\公用文件\boss-battle`（2026-12-03 实测）
> 版本：`0.0.06-A0.6`　构建：`2026-12-14`（版本号唯一来源 `公用文件\js\version.js`，页面页脚由 `[data-ws-version]` 占位注入，勿在 HTML 内硬编码）

本目录是黑屋 / 监狱共用的 BOSS 战引擎：一份 `js\` 引擎 + 两个场景外壳，靠 `window.__SCENE__` 区分场景，不再各自维护一份脚本副本。

---

## 一、入口与跳转链路

1. **统一入口** `index.html`（530 字节）：只做转发。读 `?scene=`（默认 `blackroom`），`replace()` 到 `black room/index.html` 或 `prison/index.html`，原 query 原样带过去（`lv=`、`guest=1` 不丢）。
2. **进战**：主游戏 `scene-core\game-loop.js` 中玩家与 BOSS 距离 `<= 120` 且未在跳转中时，`WS_url` 拼出 `../公用文件/boss-battle/index.html?scene=blackroom&lv=<level>[&guest=1]`。
3. **出战**：`js\config.js` 的 `SCENES[key]` 定义出口。

| 场景 | `nextUrl`（胜利「继续」） | `backUrl`（「返回」） |
| --- | --- | --- |
| blackroom | `../../../prison/prison.html?load=black` | `../../../Black room/Black room.html` |
| prison | `../../../prison/prison.html` | `../../../prison/prison.html` |

---

## 二、目录结构

```
公用文件/boss-battle/
├─ index.html                 # 统一入口，按 ?scene= 转发（530 B）
├─ style.css                  # 全屏 canvas + overlay 样式
├─ README.md                  # 本文件
├─ assets/                    # 15 张 PNG + 15 份同名字典 JSON
│  ├─ boss_black.png / boss_prison.png / player.png / wall.png / floor*.png
│  ├─ blaster.png / bone.png / crystal.png / orb.png / orb_blue.png
│  ├─ soul_red.png / soul_blue.png / soul_yellow.png
│  └─ source/*.json           # 每张图对应的图集帧数据（15 份）
├─ js/                        # 12 个引擎脚本（顺序见第三节）
├─ black room/
│  └─ index.html              # 注入 window.__SCENE__ = 'blackroom'
└─ prison/
   └─ index.html              # 注入 window.__SCENE__ = 'prison'
```

注：早期随场景页放置的 `__verify_blackroom.html` / `__verify_prison.html` 已迁出业务目录，现位于工程根的 `tools\tests\`（资源相对路径已改为 `../../公用文件/...`），不再随本目录发布。

注意：`assets\` 里**没有** `boss.png`。`config.js` 的 `bossImg` 字段仍写 `assets/boss.png`，实际绘制走 `assets.js` 按场景取 `boss_black.png` / `boss_prison.png`，改素材时别被这个字段误导。

---

## 三、12 个引擎脚本与加载顺序（写死在两个场景 `index.html` 里，顺序不能乱）

两个场景页的脚本顺序完全一致：

```
../../js/toast.js        （外部依赖：全局提示）
../../js/touch-common.js （外部依赖：window.WSTouch，触屏公共层）
settings.js → touch.js → terrain.js → config.js → iso.js → assets.js
→ bgm.js → boss-ai.js → combat.js → summon.js → render.js → battle.js
```

| # | 文件 | 职责 |
| --- | --- | --- |
| 1 | `settings.js` | 设置面板（触屏摇杆位置 / 按钮大小 / 透明度等），持久化到 `ws_global_settings`，跨页面复用 |
| 2 | `touch.js` | 战斗内触屏操作层：虚拟摇杆 + 技能按钮；桌面浏览器不创建任何 UI；外观交给 `touch-common.js` |
| 3 | `terrain.js` | 24×24 等距场地生成：围墙、石阶、峡谷、石柱、断墙、装饰火盆，输出 `MAP`（含 `spawn` / `bossHome`） |
| 4 | `config.js` | 场景表 `SCENES`、角色与世界常量、运行状态、装备数值、存档兼容读取、`markBossDefeated()` |
| 5 | `iso.js` | 等距投影与缩放：`isSmallArena()`、fit 缩放、地块/高度换算、可见裁剪 |
| 6 | `assets.js` | 精灵图与 `assets/source/*.json` 图集加载、帧取用 |
| 7 | `bgm.js` | 战斗音乐播放器：播放外部 MP3（**已取代**旧 `music.js` 的 Web Audio 合成引擎），API 仍为 `Music.play()` / `stop(fadeOut)` / `setEnabled(bool)` / `isPlaying()` |
| 8 | `boss-ai.js` | BOSS 状态机与三阶段技能（冲锋、弹幕、龙骨炮、风车激光等），含唤醒距离判定 |
| 9 | `combat.js` | 命中判定、伤害计算、弹幕推进、受击延迟结算（DoT：1 秒内扣完） |
| 10 | `summon.js` | 召唤物 `block` 小方块随从：HP 50、速度 2.3 格/秒、场上最多 1 个、开场召唤 1 个、BOSS 每 40s 检查补 1 个；玩家原地不动 0.5s 且在 2 格内才出手，单次 5 点伤害、间隔 1.05s |
| 11 | `render.js` | 绘制：地面、墙体、角色、弹幕、粒子、伤害数字、血条、雾效 |
| 12 | `battle.js` | 主循环、相机、窗口缩放、结算与按钮绑定（`initBattle` / `updateCamera`） |

> 已废弃：`music.js` 不存在于本目录，任何文档里提到它的表述都应视为过时。

---

## 四、场地：24×24 正方形等距

| 参数 | 值 | 说明 |
| --- | --- | --- |
| `WORLD_W` / `WORLD_H` | 24 / 24 | 由 `terrain.js` 定义，不是 64×64 |
| `ARENA_BORDER` | 2 | 四周 2 格封闭围墙；可走区 x/z ∈ [2, 21] |
| 边界常量 | `L=2, R=21, Tp=2, B=22` | `terrain.js` 内部碰撞用 |
| `grid` 编码 | 0 空 / 1 高 / 2 峡谷 / 3 石阶 / 4 石栅 | 存储为 `grid[z*W + x]`；`isSolid` 判非零 |
| 碰撞 | 圆碰撞，半径按边长 0.72 倍收缩 | `tileAt` / `isValid` 只允许 0 / 1 通行 |

场景出生点（`terrain.js`）：

| 场景 | 玩家 `spawn` | BOSS `bossHome` |
| --- | --- | --- |
| blackroom | `(12, 19.5)` | `(12, 5.0)` |
| prison | `(12, 19.2)` | `(12, 6.0)` |

小场地适配（`iso.js` / `battle.js`）：

- `isSmallArena()`：`WORLD_W <= 32 && WORLD_H <= 32`（24×24 恒为 true）。
- 缩放：`clamp(min(w*0.94/fitW, h*0.86/fitH), 0.40, 2.2)`，`fitW = WORLD_W*TW + WORLD_H*SH`，`fitH = WORLD_H*TH + 2.1*HU`。
- 相机：小场地锁定场心 `WORLD_W*0.5, WORLD_H*0.5`，`initBattle` 的 `CAM` 初值同样取场心。
- BOSS 唤醒距离：`min(26, WORLD_H*0.4)` = 9.6 格。

---

## 五、两个场景的差异（只在这张表里）

差异全部集中在 `js\config.js` 的 `SCENES` 表，`terrain.js` 也按场景分支生成地形：

| 字段 | blackroom（黑屋） | prison（监狱） |
| --- | --- | --- |
| `bossName` / `bossTitle` | `？ ？ ？` / 它从黑屋深处站了起来 | `狱 卒 长` / 铁链在等距的尽头拖响 |
| `bossHp` | **750**（原 1500，已下调 50%） | **500**（原 1000，已下调 50%） |
| `soulImg` / `orbImg` | `soul_yellow.png` / `orb.png` | `soul_blue.png` / `orb_blue.png` |
| `accent` / `accentSoft` | `#ff3b30` / `#ff8c42` | `#3ea8ff` / `#9fd8ff` |
| `musicName` / `musicFile` | 深室无名 / `../../音乐/black room/Nameless in the Deep.mp3` | 等距铁链 / `../../音乐/prison/Chains in Step.mp3` |
| `fogTop` / `fogBottom` | `#0a0710` / `#1a0f22` | `#050a12` / `#0c1a2a` |
| `inventory` | `fixed`（固定 2 瓶） | `prison`（读存档药水，0 则兜底 2） |
| 地形差异 | 中道石阶、四柱 2×2、中段断崖、北端祭坛台座 | 北端铁门、两道石阶、四柱 2×2、中段断崖 |

核心数值常量（`config.js`，两场景共用）：`PLAYER_MAX_HP=100`、`PLAYER_R=0.42`、`PLAYER_SPEED=6.4`、`DASH_SPEED=15.5`、`DASH_TIME=0.17`、`DASH_CD=1.15`、`MELEE_RANGE=2.15`、`MELEE_ARC=Math.PI*0.62`、`MELEE_CD=0.42`、`SHOOT_CD=0.30`、`BULLET_SPEED=17`、`BOSS_R=1.7`、`BOSS_SPEED=1.15`、`POTION_HEAL=20`、`DOT_TOTAL_SEC=1`。

---

## 六、存档交互

1. 主存档键：`SAVE_KEY = window.WS_KEYS.SAVE`（回退 `'black_room_prison_save'`），只读不整体覆写。
2. `readSaveCompat()`：同时兼容长键与短键（`level`/`lv`、`currentWeapon`/`cw`、`hasCross`/`hc`、`hasClownMask`/`hcm`、`inventorySlots`/`is`），并从背包槽统计 HP 药水数量。
3. `lvFromUrl > 0` 时 `playerLevel = clamp(lv, 1, 20)`，URL 参数优先于存档。
4. `markBossDefeated()`：先写 `ws_boss_cleared[场景] = true`；**只有 prison** 才额外给主存档写 `bd = true`（`bossDefeated`），因为黑屋写 `bd` 会让监狱页立刻判定终局跳 `forest`，打断「黑屋 → 监狱」流程。

---

## 七、约定与验收

1. 纯前端传统全局 `<script>`，无模块、无构建，**加载顺序即依赖顺序**。
2. 场景标识由场景页内联脚本写入 `window.__SCENE__`；`config.js` 取值优先级：`window.__SCENE__` → `?scene=` → `'blackroom'`。
3. 资源路径相对场景页：`assets/boss.png` 指向 `black room/assets/`，`../assets/soul_*.png` 指向 `boss-battle/assets/`，音乐用 `../../音乐/...`。
4. 编码：UTF-8 **无 BOM** + CRLF 换行（本目录存量为 CRLF；根 `.prettierrc` 现统一为 LF，改本目录文件时保持既有 CRLF，避免整文件重排）。
5. 改动后必须跑：`node tools\check-syntax.js`（语法）、`node tools\check-assets.js`（资源落地）。
6. 改了任一场景页的脚本顺序，两个场景页 + `tools\tests\` 下两个 `__verify_*.html` 都要同步。

---

## 八、脚本归属边界（X2#8，勿混用）

本目录的 `js\` 是**独立的 BOSS 战引擎**，与主游戏 `公用文件\js\` 是两套互不加载的脚本集合，二者只在「页面跳转 + 存档键 + 少量 window 全局」三个面上相接，**不共享源码**。

### 1. 边界划分

| 归属 | 路径 | 加载方 | 说明 |
| --- | --- | --- | --- |
| BOSS 战引擎（本目录私有） | `公用文件\boss-battle\js\*.js`（12 个） | 仅 `boss-battle\black room\index.html`、`boss-battle\prison\index.html` 及 `tools\tests\` 下两个自检页 | 只服务 BOSS 战页面；`settings.js`、`terrain.js`、`iso.js`、`boss-ai.js`、`battle.js` 等均为该页面专属，**禁止**在场景页或主页引入 |
| 主游戏场景脚本（公用） | `公用文件\js\scene-core\*.js` 及 `公用文件\js\script-manifest.js` 清单内 36 项 | 由 `script-manifest.js` 在 `Black room\Black room.html`、`prison\prison.html` 等场景页统一注入 | 主游戏循环（`game-loop.js`）、玩家 / 敌人 / 存档 / 背包等全部在此，**禁止**把 BOSS 战脚本混进 manifest |
| 双方共用的外部依赖 | `公用文件\js\toast.js`、`公用文件\js\touch-common.js` | 两个场景页与 BOSS 战页面**各自**用 `<script src>` 引入 | 唯一允许被两侧同时加载的脚本，改动需同时评估 BOSS 战侧影响 |
| 页面级工具脚本 | 如 `公用文件\js\hud-template.js` | 由具体页面按需引入 | 不入 manifest，也不属 BOSS 战，按页面归属判断 |

### 2. 允许跨界的三种接缝

1. **跳转 URL**：主游戏 `scene-core\game-loop.js` 拼 `../公用文件/boss-battle/index.html?scene=<blackroom|prison>&lv=<level>[&guest=1]`；BOSS 战 `js\config.js` 的 `SCENES[key].nextUrl / backUrl` 拼回场景页。参数名（`scene` / `lv` / `guest`）是硬约定，改一端必须同步另一端。
2. **存档键**：一律以 `公用文件\js\storage-keys.js` 的 `WS_KEYS` 为唯一来源（`SAVE` / `BOSS_CLEARED` 等）；BOSS 战侧只读主存档、不整体覆写，仅在 `markBossDefeated()` 中按规则补写 `bd`。
3. **window 全局**：`window.__SCENE__`（场景标识）、`window.WSTouch`（触屏公共层）、`window.WS_KEYS`（存档键）。除这三类外，**不要**在 BOSS 战脚本里读写主游戏的场景变量（`playerHP`、`bossDefeated`、`victory` 等），也不要反向依赖 BOSS 战的全局。

### 3. 同名脚本的处理口径

两侧存在**同名的独立实现**（如 `settings.js`、`touch.js` 在主侧与 BOSS 侧各有一份，内容不同）。处理原则：

- 以**加载方**判定归属，不以文件名判定；两侧同名文件互不覆盖、互不 import。
- 修 BOSS 战问题只动 `boss-battle\js\`，修主游戏问题只动 `公用文件\js\`，**禁止**为「统一」而把一侧脚本指向另一侧路径。
- 若确需共享逻辑，抽到 `公用文件\js\` 下的独立公共脚本（如 `touch-common.js` 的做法），再由两侧各自 `<script src>` 引入，而不是互相引用对方目录。

### 4. 验收补充

改动本目录任一脚本后，除第七节的 `check-syntax` / `check-assets`，还需人工确认：两个场景页与 `tools\tests\` 下两个 `__verify_*.html` 的脚本顺序仍一致，`SCENES` 两个场景条目字段齐全。

## 九、已知待办（截至 2026-12-03）

1. `config.js` 的 `bossImg: 'assets/boss.png'` 与 `assets\` 实际文件不符（实际是 `boss_black.png` / `boss_prison.png`），建议改为按场景取值或补一张 `boss.png`。
2. 兼容版 `0.0.05-A0.5-compatibility` 与本目录不同步（其 `settings.js`、`touch.js` 及两个场景页均有差异）。
3. 24×24 改造后未复测性能基线，第 2 代的 32.5 / 36.5 / 34 FPS 是 64×64 时代数据，不可引用。
*（内容由AI生成，仅供参考）*
