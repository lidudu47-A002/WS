/* =====================================================================
 * static-cache.js —— 静态内容离屏缓存（优化报告 4.4 / P1）
 * ---------------------------------------------------------------------
 * 问题：主引擎的静态地图块、HUD 底板/分隔线/图标底框、宠物精灵贴图
 *       全部在每帧 draw 路径里用矢量指令重画，帧开销随图层增多线性上升。
 * 做法：把「像素结果恒定」的内容一次性烘焙到离屏 canvas，主循环只做
 *       drawImage 合成。三类缓存统一走本模块，保证：
 *         1) 贴图按 dpr 生成（位图尺寸 = 逻辑尺寸 × dpr，画笔按逻辑坐标作画）；
 *         2) 缓存键含 dpr 语义（dpr 变化时整池作废，见 refreshDpr）；
 *         3) resize / orientationchange 后整池清空重建；
 *         4) 预算内 LRU 淘汰，避免地图块把显存吃满。
 *
 * 只缓存「不含动态数值与动画进度」的内容：
 *   可以缓存 —— 地形色块/牢房格/装饰块、HUD 底板分隔线与图标底框、宠物静态精灵；
 *   不可缓存 —— 血条填充比例、HP 数值文本、充能百分比、gif 动画帧、旋转/缩放相位。
 *
 * 与 glow-cache.js（WSGlow）的分工：WSGlow 负责「发光/模糊」类贴图，
 * 本模块负责「形状/布局」类贴图，两者都按 dpr 生成，互不共享池。
 * ===================================================================== */
window.WSStatic = (function () {
  // 与 constants.js 的 WS_DPR_MAX 口径保持一致（上限 2，避免显存翻倍）
  var DPR_MAX = 2;
  // 贴图总预算与条目上限：地形块单块最大约 400×400 逻辑像素（dpr2 → 2.6MB），
  // 40MB 可容纳约 15 块，足够覆盖一屏 3 块 + 滚动预取；超出按 LRU 淘汰。
  var MAX_BYTES = 40 * 1024 * 1024;
  var MAX_ITEMS = 160;

  var pool = {};        // key -> { cv, w, h, bytes }
  var order = [];       // LRU 顺序（尾部最新）
  var bytes = 0;
  var F = 0;            // 当前贴图 dpr；0 表示尚未初始化
  var hits = 0;
  var misses = 0;

  function currentDpr() {
    var raw = window.devicePixelRatio || 1;
    var d = Math.min(Math.max(raw, 1), DPR_MAX);
    return d > 0 ? d : 1;
  }

  function clear() {
    pool = {};
    order.length = 0;
    bytes = 0;
  }

  // dpr 变化 → 全部贴图失效（含 dpr 的缓存键语义在此集中实现）
  function refreshDpr() {
    var f = currentDpr();
    if (f !== F) {
      F = f;
      clear();
    }
    return F;
  }

  function touch(key) {
    var i = order.indexOf(key);
    if (i >= 0) order.splice(i, 1);
    order.push(key);
  }

  function evictIfNeeded() {
    while (order.length && (bytes > MAX_BYTES || order.length > MAX_ITEMS)) {
      var k = order.shift();
      var it = pool[k];
      if (!it) continue;
      bytes -= it.bytes;
      delete pool[k];
    }
  }

  // 烘焙一张贴图：w/h 为逻辑像素，paint(g, w, h) 内部一律按逻辑坐标作画
  function build(key, w, h, paint) {
    var f = refreshDpr();
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    var cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w * f));
    cv.height = Math.max(1, Math.round(h * f));
    var g = cv.getContext('2d');
    if (!g) return null;
    g.setTransform(f, 0, 0, f, 0, 0);
    g.imageSmoothingEnabled = false;   // 像素风：采样走最近邻，与主画布一致
    try {
      paint(g, w, h);
    } catch (e) {
      return null;
    }
    var item = { cv: cv, w: w, h: h, bytes: cv.width * cv.height * 4 };
    // 同 key 重建（尺寸或内容版本变化）时先扣掉旧的字节数，避免 LRU 记账重复
    if (pool[key]) bytes -= pool[key].bytes;
    pool[key] = item;
    touch(key);
    bytes += item.bytes;
    evictIfNeeded();
    // 单条贴图超预算时可能刚被淘汰，此时仍返回可用对象（本次照常合成）
    return item;
  }

  // 取贴图（命中返回缓存，未命中现场烘焙）。key 必须由调用方带上「内容版本」，
  // 例如地形块用 terrain:{场景签名}:{块号}，HUD 用 hud:{元素名}。
  function get(key, w, h, paint) {
    refreshDpr();
    var item = pool[key];
    if (item && item.w === Math.round(w) && item.h === Math.round(h)) {
      hits++;
      touch(key);
      return item;
    }
    misses++;
    return build(key, w, h, paint);
  }

  // 把某张已加载完成的图片预缩放成贴图（宠物精灵等「源图被反复缩放」的场景）
  function sprite(key, img, srcW, srcH, dstW, dstH) {
    var w = (typeof dstW === 'number' && dstW > 0) ? dstW : srcW;
    var h = (typeof dstH === 'number' && dstH > 0) ? dstH : srcH;
    if (!img || !img.complete || !img.naturalWidth) return null;
    return get(key, w, h, function (g) {
      g.clearRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
    });
  }

  // 按贴图自身的逻辑尺寸合成（贴图位图密度由 dpr 控制，业务坐标不变）
  function draw(ctx, item, x, y) {
    if (!item || !item.cv) return;
    ctx.drawImage(item.cv, x, y, item.w, item.h);
  }

  // 自定义目标尺寸合成
  function drawSize(ctx, item, x, y, w, h) {
    if (!item || !item.cv) return;
    ctx.drawImage(item.cv, x, y, w, h);
  }

  // resize / 跨屏 dpr 变化：整池作废，下一帧按新尺寸重建
  function invalidate() {
    clear();
    F = 0;
  }

  function stats() {
    return { dpr: F || currentDpr(), items: order.length, bytes: bytes, hits: hits, misses: misses };
  }

  window.addEventListener('resize', invalidate);
  window.addEventListener('orientationchange', invalidate);
  if (window.matchMedia) {
    // 多屏拖动时部分浏览器只改 devicePixelRatio 而不触发 resize，这里兜住
    try {
      var mq = window.matchMedia('(resolution: ' + currentDpr() + 'dppx)');
      if (mq && mq.addEventListener) mq.addEventListener('change', invalidate);
    } catch (e) { /* matchMedia 不可用时静默跳过 */ }
  }

  return {
    get: get,
    sprite: sprite,
    draw: draw,
    drawSize: drawSize,
    clear: clear,
    invalidate: invalidate,
    dpr: function () { return refreshDpr(); },
    stats: stats
  };
})();
