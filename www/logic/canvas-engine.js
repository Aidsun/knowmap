// ============================================
// KnowMap · Canvas Engine
// 逻辑层 - 无限画布引擎
// 功能:
//  - 世界坐标系与视口变换
//  - 平移/缩放 (0.1x - 10x)
//  - 网格背景渲染
//  - 视口剔除 (只渲染可见节点)
//  - 脏区域重绘
//  - 贝塞尔连线绘制
//  对应文档 3.1 无限画布引擎
// ============================================

import { Limits, NodeShapes } from '../data/schema.js';

/**
 * 2D 摄像机 - 处理世界坐标 ↔ 屏幕坐标
 * world = (wx, wy)  ;  screen = (sx, sy)
 * 变换: sx = (wx - cam.x) * cam.scale + viewport.width/2
 *       sy = (wy - cam.y) * cam.scale + viewport.height/2
 */
export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.scale = 1;
    this.vpWidth = 0;
    this.vpHeight = 0;
  }

  resize(w, h) {
    this.vpWidth = w;
    this.vpHeight = h;
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.x) * this.scale + this.vpWidth / 2,
      y: (wy - this.y) * this.scale + this.vpHeight / 2,
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.vpWidth / 2) / this.scale + this.x,
      y: (sy - this.vpHeight / 2) / this.scale + this.y,
    };
  }

  /** 获取当前视口在世界坐标下的范围 (用于剔除) */
  getViewportBounds() {
    const halfW = this.vpWidth / 2 / this.scale;
    const halfH = this.vpHeight / 2 / this.scale;
    return {
      left: this.x - halfW,
      top: this.y - halfH,
      right: this.x + halfW,
      bottom: this.y + halfH,
    };
  }

  /** 平移 (屏幕坐标增量) */
  pan(dx, dy) {
    this.x -= dx / this.scale;
    this.y -= dy / this.scale;
  }

  /** 缩放 (以屏幕坐标点为锚点) */
  zoomAt(sx, sy, factor) {
    const newScale = Math.max(Limits.ZOOM_MIN, Math.min(Limits.ZOOM_MAX, this.scale * factor));
    if (newScale === this.scale) return;
    // 保持锚点位置不变
    const before = this.screenToWorld(sx, sy);
    this.scale = newScale;
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  }

  /** 适配所有节点到屏幕 */
  fitTo(rects, padding = 80) {
    if (!rects.length) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const r of rects) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    }
    const w = maxX - minX;
    const h = maxY - minY;
    if (w <= 0 || h <= 0) return;
    const sx = (this.vpWidth - padding * 2) / w;
    const sy = (this.vpHeight - padding * 2) / h;
    this.scale = Math.max(Limits.ZOOM_MIN, Math.min(Limits.ZOOM_MAX, Math.min(sx, sy)));
    this.x = minX + w / 2;
    this.y = minY + h / 2;
  }
}

/**
 * 画布引擎 - 无限画布的核心
 * 负责: 渲染、命中检测、拖拽、连线交互
 */
export class CanvasEngine {
  constructor(canvas, overlay, minimapCanvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.overlay = overlay;
    this.minimapCanvas = minimapCanvas;
    this.minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

    this.camera = new Camera();
    this.nodes = new Map();      // id -> node
    this.connections = new Map(); // id -> connection
    this.selectedIds = new Set();
    this.hoveredId = null;

    // 交互状态
    this.dragging = null;       // { type: 'node'|'pan'|'connect'|'resize', ... }
    this.connecting = null;     // { fromNodeId, fromPort, mouseX, mouseY }
    this.dirty = true;

    // 网格
    this.gridSize = 40;
    this.gridDotSize = 1;

    // 回调
    this.onNodeSelect = () => {};
    this.onNodeChange = () => {};
    this.onNodeDelete = () => {};
    this.onConnectionCreate = () => {};
    this.onConnectionDelete = () => {};
    this.onViewportChange = () => {};
    this.onCanvasClick = () => {};

    this._setupSize();
    this._setupEvents();
    this._setupRenderLoop();
  }

  // ---------- 公共 API ----------

  setNodes(nodes) {
    this.nodes = new Map(nodes.map(n => [n.id, n]));
    this.dirty = true;
  }

  upsertNode(node) {
    this.nodes.set(node.id, node);
    this.dirty = true;
  }

  removeNode(id) {
    this.nodes.delete(id);
    this.selectedIds.delete(id);
    // 同步删除关联连线
    for (const [cid, c] of this.connections) {
      if (c.fromNodeId === id || c.toNodeId === id) {
        this.connections.delete(cid);
      }
    }
    this.dirty = true;
  }

  setConnections(conns) {
    this.connections = new Map(conns.map(c => [c.id, c]));
    this.dirty = true;
  }

  upsertConnection(conn) {
    this.connections.set(conn.id, conn);
    this.dirty = true;
  }

  removeConnection(id) {
    this.connections.delete(id);
    this.dirty = true;
  }

  selectOnly(id) {
    this.selectedIds.clear();
    if (id) this.selectedIds.add(id);
    this.dirty = true;
    this.onNodeSelect(id ? this.nodes.get(id) : null);
  }

  selectAdd(id) {
    if (this.selectedIds.has(id)) this.selectedIds.delete(id);
    else this.selectedIds.add(id);
    this.dirty = true;
  }

  getSelectedNodes() {
    return [...this.selectedIds].map(id => this.nodes.get(id)).filter(Boolean);
  }

  fitToAll() {
    const rects = [...this.nodes.values()].map(n => ({
      x: n.x, y: n.y, width: n.width, height: n.height,
    }));
    this.camera.fitTo(rects);
    this.dirty = true;
    this.onViewportChange();
  }

  setZoom(scale, centerX = null, centerY = null) {
    const sx = centerX ?? this.canvas.width / 2;
    const sy = centerY ?? this.canvas.height / 2;
    const factor = scale / this.camera.scale;
    this.camera.zoomAt(sx, sy, factor);
    this.dirty = true;
    this.onViewportChange();
  }

  centerOn(worldX, worldY) {
    this.camera.x = worldX;
    this.camera.y = worldY;
    this.dirty = true;
    this.onViewportChange();
  }

  // ---------- 内部: 尺寸 ----------

  _setupSize() {
    const resize = () => {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.canvas.width = rect.width * dpr;
      this.canvas.height = rect.height * dpr;
      this.canvas.style.width = rect.width + 'px';
      this.canvas.style.height = rect.height + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.camera.resize(rect.width, rect.height);
      if (this.minimapCanvas) {
        const mr = this.minimapCanvas.parentElement.getBoundingClientRect();
        this.minimapCanvas.width = mr.width * dpr;
        this.minimapCanvas.height = mr.height * dpr;
        this.minimapCanvas.style.width = mr.width + 'px';
        this.minimapCanvas.style.height = mr.height + 'px';
        this.minimapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      this.dirty = true;
    };
    resize();
    window.addEventListener('resize', resize);
    new ResizeObserver(resize).observe(this.canvas.parentElement);
  }

  // ---------- 内部: 事件 ----------

  _setupEvents() {
    const c = this.canvas;

    // 鼠标事件
    c.addEventListener('mousedown', this._onMouseDown.bind(this));
    c.addEventListener('mousemove', this._onMouseMove.bind(this));
    c.addEventListener('mouseup', this._onMouseUp.bind(this));
    c.addEventListener('mouseleave', this._onMouseUp.bind(this));
    c.addEventListener('wheel', this._onWheel.bind(this), { passive: false });
    c.addEventListener('dblclick', this._onDblClick.bind(this));
    c.addEventListener('contextmenu', this._onContextMenu.bind(this));

    // 触摸事件（移动端核心）
    c.addEventListener('touchstart', this._onTouchStart.bind(this), { passive: false });
    c.addEventListener('touchmove', this._onTouchMove.bind(this), { passive: false });
    c.addEventListener('touchend', this._onTouchEnd.bind(this), { passive: false });
    c.addEventListener('touchcancel', this._onTouchEnd.bind(this), { passive: false });

    // 键盘
    window.addEventListener('keydown', this._onKeyDown.bind(this));
  }

  // ---------- 触摸事件（移动端） ----------

  _initTouchState() {
    if (!this._touch) {
      this._touch = {
        active: false,
        startTime: 0,
        startX: 0,
        startY: 0,
        lastX: 0,
        lastY: 0,
        pinchDist0: 0,       // 初始双指距离
        scale0: 1,            // 初始缩放
        centerX0: 0,
        centerY0: 0,
        mode: 'none',         // 'none' | 'tap' | 'pan' | 'pinch' | 'longpress' | 'dbltap'
        longpressTimer: null,
        tapCount: 0,
        lastTapTime: 0,
        moved: false,
        nodeMoved: false,
        pendingTapNodeId: null,
      };
    }
  }

  _getTouches(e) {
    return [...e.touches];
  }

  _touchDist(t1, t2) {
    const dx = t2.clientX - t1.clientX;
    const dy = t2.clientY - t1.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  _touchCenter(t1, t2) {
    return {
      x: (t1.clientX + t2.clientX) / 2,
      y: (t1.clientY + t2.clientY) / 2,
    };
  }

  _onTouchStart(e) {
    e.preventDefault();
    this._initTouchState();
    const t = this._touch;
    const touches = this._getTouches(e);
    t.active = true;
    t.startTime = Date.now();
    t.moved = false;
    t.nodeMoved = false;

    if (touches.length === 1) {
      // 单指
      const touch = touches[0];
      const rect = this.canvas.getBoundingClientRect();
      t.startX = t.lastX = touch.clientX;
      t.startY = t.lastY = touch.clientY;

      // 命中检测
      const world = this.camera.screenToWorld(touch.clientX - rect.left, touch.clientY - rect.top);
      const hit = this._hitTest(world.x, world.y);
      t.pendingTapNodeId = hit?.nodeId || null;

      // 长按定时器（500ms → context menu / node select）
      t.longpressTimer = setTimeout(() => {
        if (!t.moved && !t.nodeMoved) {
          if (t.pendingTapNodeId) {
            this.selectOnly(t.pendingTapNodeId);
            this.onNodeSelect(this.nodes.get(t.pendingTapNodeId));
          }
          // 触发长按回调（UI 层可在此弹出菜单）
          this.onCanvasClick(world.x, world.y, { longpress: true, nodeId: t.pendingTapNodeId });
          t.mode = 'longpress';
        }
      }, 500);

      t.mode = 'tap';

    } else if (touches.length === 2) {
      // 双指
      clearTimeout(t.longpressTimer);
      t.pinchDist0 = this._touchDist(touches[0], touches[1]);
      t.scale0 = this.camera.scale;
      const center = this._touchCenter(touches[0], touches[1]);
      const rect = this.canvas.getBoundingClientRect();
      t.centerX0 = center.x - rect.left;
      t.centerY0 = center.y - rect.top;
      t.mode = 'pinch';
      t.moved = true;
      this.canvas.classList.add('panning');
    }
  }

  _onTouchMove(e) {
    e.preventDefault();
    if (!this._touch?.active) return;
    const t = this._touch;
    const touches = this._getTouches(e);

    if (touches.length === 1) {
      const touch = touches[0];
      const dx = touch.clientX - t.lastX;
      const dy = touch.clientY - t.lastY;

      // 判断是否移动了（阈值 8px）
      if (Math.abs(touch.clientX - t.startX) > 8 || Math.abs(touch.clientY - t.startY) > 8) {
        t.moved = true;
        clearTimeout(t.longpressTimer);
      }

      if (t.mode === 'tap' || t.mode === 'pan') {
        if (t.moved) {
          t.mode = 'pan';
          this.canvas.classList.add('panning');
          this.camera.pan(dx, dy);
          this.dirty = true;
          this.onViewportChange();
          t.lastX = touch.clientX;
          t.lastY = touch.clientY;
        }
      }

    } else if (touches.length === 2 && t.mode === 'pinch') {
      // 双指缩放
      const dist = this._touchDist(touches[0], touches[1]);
      const factor = dist / t.pinchDist0;
      const rect = this.canvas.getBoundingClientRect();
      const center = this._touchCenter(touches[0], touches[1]);
      const sx = center.x - rect.left;
      const sy = center.y - rect.top;

      const newScale = Math.max(Limits.ZOOM_MIN, Math.min(Limits.ZOOM_MAX, t.scale0 * factor));
      if (newScale !== this.camera.scale) {
        // 以双指中心为锚点缩放
        const before = this.camera.screenToWorld(sx, sy);
        this.camera.scale = newScale;
        const after = this.camera.screenToWorld(sx, sy);
        this.camera.x += before.x - after.x;
        this.camera.y += before.y - after.y;
        this.dirty = true;
        this.onViewportChange();
      }
    }
  }

  _onTouchEnd(e) {
    if (!this._touch) return;
    const t = this._touch;
    const elapsed = Date.now() - t.startTime;
    const touches = this._getTouches(e);

    clearTimeout(t.longpressTimer);
    this.canvas.classList.remove('panning');

    // 还在触摸中（可能有手指没松开）
    if (touches.length > 0) {
      t.active = true;
      return;
    }

    const rect = this.canvas.getBoundingClientRect();

    if (t.mode === 'tap' && !t.moved && elapsed < 300) {
      // 检测双击
      const now = Date.now();
      if (now - t.lastTapTime < 350 && t.lastTapNodeId === t.pendingTapNodeId) {
        // 双击：空白处创建节点
        const touch = e.changedTouches[0];
        const world = this.camera.screenToWorld(touch.clientX - rect.left, touch.clientY - rect.top);
        const hit = this._hitTest(world.x, world.y);
        if (!hit) {
          this.onCanvasClick(world.x, world.y, { dblclick: true });
        } else {
          // 双击节点 → 选中并打开内容面板
          this.selectOnly(hit.nodeId);
          this.onNodeSelect(this.nodes.get(hit.nodeId));
        }
        t.mode = 'dbltap';
      } else {
        // 单击
        if (t.pendingTapNodeId) {
          this.selectOnly(t.pendingTapNodeId);
          this.onNodeSelect(this.nodes.get(t.pendingTapNodeId));
        } else {
          const touch = e.changedTouches[0];
          const world = this.camera.screenToWorld(touch.clientX - rect.left, touch.clientY - rect.top);
          this.selectOnly(null);
          this.onCanvasClick(world.x, world.y);
        }
      }
      t.lastTapTime = now;
      t.lastTapNodeId = t.pendingTapNodeId;
    }

    t.active = false;
    t.mode = 'none';
    t.moved = false;
    t.nodeMoved = false;
  }

  _getMousePos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  _onMouseDown(e) {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      // 中键 / Alt+左键 = 平移
      this.dragging = { type: 'pan', startX: e.clientX, startY: e.clientY };
      this.canvas.classList.add('panning');
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;

    const pos = this._getMousePos(e);
    const world = this.camera.screenToWorld(pos.x, pos.y);

    // 命中检测
    const hit = this._hitTest(world.x, world.y);

    if (hit && hit.type === 'port') {
      // 拖动连线
      this.connecting = {
        fromNodeId: hit.nodeId,
        fromPort: hit.port,
        startX: pos.x,
        startY: pos.y,
        mouseX: pos.x,
        mouseY: pos.y,
      };
      this.canvas.classList.add('connecting');
      e.preventDefault();
      return;
    }

    if (hit && hit.type === 'node') {
      // 选中/拖动节点
      const node = this.nodes.get(hit.nodeId);
      if (e.shiftKey) {
        this.selectAdd(hit.nodeId);
      } else if (!this.selectedIds.has(hit.nodeId)) {
        this.selectOnly(hit.nodeId);
      }
      this.dragging = {
        type: 'node',
        startX: world.x,
        startY: world.y,
        nodeStartPositions: new Map(
          this.getSelectedNodes().map(n => [n.id, { x: n.x, y: n.y }])
        ),
        movingNode: node,
      };
      e.preventDefault();
      return;
    }

    // 空白处 - 清空选择
    if (!e.shiftKey) this.selectOnly(null);
    this.onCanvasClick(world.x, world.y);
  }

  _onMouseMove(e) {
    const pos = this._getMousePos(e);

    if (this.dragging?.type === 'pan') {
      const dx = e.clientX - this.dragging.startX;
      const dy = e.clientY - this.dragging.startY;
      this.dragging.startX = e.clientX;
      this.dragging.startY = e.clientY;
      this.camera.pan(dx, dy);
      this.dirty = true;
      this.onViewportChange();
      return;
    }

    if (this.dragging?.type === 'node') {
      const world = this.camera.screenToWorld(pos.x, pos.y);
      const dx = world.x - this.dragging.startX;
      const dy = world.y - this.dragging.startY;
      for (const [id, start] of this.dragging.nodeStartPositions) {
        const n = this.nodes.get(id);
        if (!n) continue;
        n.x = start.x + dx;
        n.y = start.y + dy;
      }
      this.dirty = true;
      this.onNodeChange([...this.nodes.values()]);
      return;
    }

    if (this.connecting) {
      this.connecting.mouseX = pos.x;
      this.connecting.mouseY = pos.y;
      this.dirty = true;
      return;
    }

    // hover 状态
    const world = this.camera.screenToWorld(pos.x, pos.y);
    const hit = this._hitTest(world.x, world.y);
    const newHover = hit?.nodeId || null;
    if (newHover !== this.hoveredId) {
      this.hoveredId = newHover;
      this.dirty = true;
    }
  }

  _onMouseUp(e) {
    if (this.dragging?.type === 'pan') {
      this.dragging = null;
      this.canvas.classList.remove('panning');
      return;
    }
    if (this.dragging?.type === 'node') {
      this.dragging = null;
      this.onNodeChange([...this.nodes.values()]);
      return;
    }
    if (this.connecting) {
      const pos = this._getMousePos(e);
      const world = this.camera.screenToWorld(pos.x, pos.y);
      const hit = this._hitTest(world.x, world.y);
      if (hit && hit.type === 'port' && hit.nodeId !== this.connecting.fromNodeId) {
        // 创建连线
        const conn = {
          id: crypto.randomUUID(),
          fromNodeId: this.connecting.fromPort === 'out' ? this.connecting.fromNodeId : hit.nodeId,
          toNodeId: this.connecting.fromPort === 'out' ? hit.nodeId : this.connecting.fromNodeId,
          label: '',
          style: {},
          createdAt: Date.now(),
        };
        this.upsertConnection(conn);
        this.onConnectionCreate(conn);
      }
      this.connecting = null;
      this.canvas.classList.remove('connecting');
      this.dirty = true;
      return;
    }
  }

  _onWheel(e) {
    e.preventDefault();
    const pos = this._getMousePos(e);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    this.camera.zoomAt(pos.x, pos.y, factor);
    this.dirty = true;
    this.onViewportChange();
  }

  _onDblClick(e) {
    const pos = this._getMousePos(e);
    const world = this.camera.screenToWorld(pos.x, pos.y);
    const hit = this._hitTest(world.x, world.y);
    if (!hit) {
      // 在空白处双击 - 由 UI 层决定创建节点类型
      this.onCanvasClick(world.x, world.y, { dblclick: true });
    }
  }

  _onContextMenu(e) {
    e.preventDefault();
    const pos = this._getMousePos(e);
    const world = this.camera.screenToWorld(pos.x, pos.y);
    const hit = this._hitTest(world.x, world.y);
    if (hit && hit.type === 'node') {
      // 由 UI 层判断是否弹出菜单
      this.onCanvasClick(world.x, world.y, { rightclick: true, nodeId: hit.nodeId });
    }
  }

  _onKeyDown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (this.selectedIds.size > 0) {
        const toDelete = [...this.selectedIds];
        for (const id of toDelete) {
          this.removeNode(id);
          this.onNodeDelete(id);
        }
        this.selectOnly(null);
        e.preventDefault();
      }
    }
    if (e.key === 'Escape') {
      this.selectOnly(null);
      this.connecting = null;
      this.dragging = null;
      this.dirty = true;
    }
    if (e.key === '0') {
      this.setZoom(1);
    }
    if (e.key === 'f') {
      this.fitToAll();
    }
  }

  // ---------- 内部: 命中检测 ----------

  _hitTest(wx, wy) {
    // 从后往前遍历 (后面的节点在上层)
    const list = [...this.nodes.values()];
    for (let i = list.length - 1; i >= 0; i--) {
      const n = list[i];
      if (!this._pointInShape(wx, wy, n)) continue;
      // 检测端口
      const outPort = this._hitPort(n, 'out', wx, wy);
      if (outPort) return { type: 'port', nodeId: n.id, port: 'out' };
      const inPort = this._hitPort(n, 'in', wx, wy);
      if (inPort) return { type: 'port', nodeId: n.id, port: 'in' };
      return { type: 'node', nodeId: n.id };
    }
    return null;
  }

  /** 判断世界坐标点是否在节点形状内 */
  _pointInShape(wx, wy, node) {
    const shape = node.style?.shape || NodeShapes.ROUNDED;
    switch (shape) {
      case NodeShapes.CIRCLE: {
        const cx = node.x + node.width / 2;
        const cy = node.y + node.height / 2;
        const rx = node.width / 2;
        const ry = node.height / 2;
        // 椭圆方程：(x-cx)²/rx² + (y-cy)²/ry² <= 1
        const dx = (wx - cx) / rx;
        const dy = (wy - cy) / ry;
        return dx * dx + dy * dy <= 1;
      }
      case NodeShapes.DIAMOND: {
        const cx = node.x + node.width / 2;
        const cy = node.y + node.height / 2;
        const hw = node.width / 2;
        const hh = node.height / 2;
        // 菱形内部：|x-cx|/hw + |y-cy|/hh <= 1
        return Math.abs(wx - cx) / hw + Math.abs(wy - cy) / hh <= 1;
      }
      case NodeShapes.RECT:
      case NodeShapes.ROUNDED:
      default:
        return (
          wx >= node.x && wx <= node.x + node.width &&
          wy >= node.y && wy <= node.y + node.height
        );
    }
  }

  _hitPort(node, side, wx, wy) {
    const portSize = 10 / this.camera.scale;
    const portX = side === 'out' ? node.x + node.width : node.x;
    const portY = node.y + node.height / 2;
    return Math.abs(wx - portX) <= portSize / 2 && Math.abs(wy - portY) <= portSize / 2;
  }

  // ---------- 渲染 ----------

  _setupRenderLoop() {
    const loop = () => {
      if (this.dirty) {
        this._render();
        this._renderMinimap();
        this.dirty = false;
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  invalidate() {
    this.dirty = true;
  }

  _render() {
    const ctx = this.ctx;
    const w = this.canvas.width / (window.devicePixelRatio || 1);
    const h = this.canvas.height / (window.devicePixelRatio || 1);
    const cam = this.camera;

    // 清空
    ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--bg-canvas').trim() || '#f5f5f0';
    ctx.fillRect(0, 0, w, h);

    // 网格
    this._drawGrid(ctx, w, h);

    // 连线
    const bounds = cam.getViewportBounds();
    for (const conn of this.connections.values()) {
      const fromNode = this.nodes.get(conn.fromNodeId);
      const toNode = this.nodes.get(conn.toNodeId);
      if (!fromNode || !toNode) continue;
      this._drawConnection(ctx, fromNode, toNode, conn);
    }

    // 拖拽中的临时连线
    if (this.connecting) {
      const from = this.nodes.get(this.connecting.fromNodeId);
      if (from) {
        const start = this.connecting.fromPort === 'out'
          ? { x: from.x + from.width, y: from.y + from.height / 2 }
          : { x: from.x, y: from.y + from.height / 2 };
        const end = this.camera.screenToWorld(this.connecting.mouseX, this.connecting.mouseY);
        ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--accent').trim() || '#3b82f6';
        ctx.setLineDash([4, 3]);
        this._drawBezier(ctx, start, end);
        ctx.setLineDash([]);
      }
    }

    // 节点 (视口剔除)
    for (const node of this.nodes.values()) {
      if (
        node.x + node.width < bounds.left ||
        node.x > bounds.right ||
        node.y + node.height < bounds.top ||
        node.y > bounds.bottom
      ) continue;
      this._drawNode(ctx, node, cam);
    }

    // 选中外框
    if (this.selectedIds.size > 0) {
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 2 / cam.scale;
      ctx.setLineDash([6 / cam.scale, 4 / cam.scale]);
      for (const id of this.selectedIds) {
        const n = this.nodes.get(id);
        if (!n) continue;
        ctx.strokeRect(n.x - 4 / cam.scale, n.y - 4 / cam.scale, n.width + 8 / cam.scale, n.height + 8 / cam.scale);
      }
      ctx.setLineDash([]);
    }
  }

  _drawGrid(ctx, w, h) {
    const cam = this.camera;
    const bounds = cam.getViewportBounds();
    const baseSize = this.gridSize;
    const size = baseSize * cam.scale;
    if (size < 8) return; // 太小就不画
    const offsetX = ((cam.x - cam.vpWidth / 2 / cam.scale) % baseSize) * cam.scale + cam.vpWidth / 2;
    const offsetY = ((cam.y - cam.vpHeight / 2 / cam.scale) % baseSize) * cam.scale + cam.vpHeight / 2;

    const gridColor = getComputedStyle(document.body).getPropertyValue('--bg-grid').trim() || '#ebe9e2';
    ctx.fillStyle = gridColor;
    for (let x = offsetX % size - size; x < w + size; x += size) {
      for (let y = offsetY % size - size; y < h + size; y += size) {
        ctx.fillRect(x, y, this.gridDotSize, this.gridDotSize);
      }
    }
  }

  _drawShape(ctx, node, pos, w, h, fillColor, strokeColor, lineWidth) {
    const shape = node.style?.shape || NodeShapes.ROUNDED;
    ctx.fillStyle = fillColor;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();

    switch (shape) {
      case NodeShapes.RECT:
        ctx.rect(pos.x, pos.y, w, h);
        break;
      case NodeShapes.CIRCLE: {
        const cx = pos.x + w / 2;
        const cy = pos.y + h / 2;
        const rx = w / 2;
        const ry = h / 2;
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        break;
      }
      case NodeShapes.DIAMOND: {
        const cx = pos.x + w / 2;
        const cy = pos.y + h / 2;
        ctx.moveTo(cx, pos.y);
        ctx.lineTo(pos.x + w, cy);
        ctx.lineTo(cx, pos.y + h);
        ctx.lineTo(pos.x, cy);
        ctx.closePath();
        break;
      }
      case NodeShapes.ROUNDED:
      default: {
        const r = (node.style?.borderRadius ?? 6) * Math.min(1, w / node.width || 1);
        this._roundRect(ctx, pos.x, pos.y, w, h, r);
        break;
      }
    }
    ctx.fill();
    ctx.stroke();
  }

  _drawNode(ctx, node, cam) {
    const pos = cam.worldToScreen(node.x, node.y);
    const w = node.width * cam.scale;
    const h = node.height * cam.scale;
    const isSelected = this.selectedIds.has(node.id);
    const isHover = this.hoveredId === node.id;
    const shape = node.style?.shape || NodeShapes.ROUNDED;

    // 背景色
    let fillColor = node.style?.fillColor || '#ffffff';
    if (node.type === 'chapter') fillColor = '#dbeafe';
    // 选中/悬停边框
    let borderColor = isSelected || isHover
      ? '#3b82f6'
      : (node.style?.borderColor || '#c8c4b8');
    let lineWidth = (isSelected ? 2 : 1) / cam.scale;

    // 绘制形状背景
    this._drawShape(ctx, node, pos, w, h, fillColor, borderColor, lineWidth);

    // 手绘笔迹
    if (node.strokes?.length && cam.scale > 0.25) {
      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.scale(cam.scale, cam.scale);
      for (const stroke of node.strokes) {
        if (!stroke.points?.length) continue;
        ctx.strokeStyle = stroke.color || '#3b82f6';
        ctx.lineWidth = stroke.lineWidth || 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        const pts = stroke.points;
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length - 1; i++) {
          const mx = (pts[i].x + pts[i + 1].x) / 2;
          const my = (pts[i].y + pts[i + 1].y) / 2;
          ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
        }
        if (pts.length > 1) {
          ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 文字内容（circle/diamond 时调整位置居中）
    const isCircleOrDiamond = shape === NodeShapes.CIRCLE || shape === NodeShapes.DIAMOND;
    const textX = isCircleOrDiamond ? pos.x + w / 2 : pos.x + 8;
    const textAlign = isCircleOrDiamond ? 'center' : 'left';

    const title = node.title || this._typeLabel(node.type);
    ctx.fillStyle = node.type === 'chapter' ? '#1e40af' : '#2a2a2a';
    ctx.font = `${12 * Math.min(1, cam.scale)}px -apple-system, "PingFang SC", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = textAlign;
    const titleX = isCircleOrDiamond ? pos.x + w / 2 : pos.x + 8;
    ctx.fillText(title, titleX, pos.y + 8, isCircleOrDiamond ? w - 8 : w - 16);
    ctx.textAlign = 'left'; // 恢复默认

    // 内容预览
    if (node.content && cam.scale > 0.4) {
      ctx.fillStyle = '#6b6b6b';
      const fontSize = 11 * Math.min(1, cam.scale);
      ctx.font = `${fontSize}px -apple-system, "PingFang SC", sans-serif`;
      const maxLines = Math.floor((h - 30) / (fontSize * 1.4));
      const text = this._truncateText(node.content, maxLines, w - 16, ctx);
      const contentX = isCircleOrDiamond ? pos.x + w / 2 : pos.x + 8;
      ctx.textAlign = textAlign;
      ctx.fillText(text, contentX, pos.y + 26, isCircleOrDiamond ? w - 8 : w - 16);
      ctx.textAlign = 'left';
    }

    // 端口
    if (cam.scale > 0.5) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 1.5 / cam.scale;
      // in
      ctx.beginPath();
      ctx.arc(pos.x, pos.y + h / 2, 4 / cam.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // out
      ctx.beginPath();
      ctx.arc(pos.x + w, pos.y + h / 2, 4 / cam.scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  _drawConnection(ctx, from, to, conn) {
    const start = { x: from.x + from.width, y: from.y + from.height / 2 };
    const end = { x: to.x, y: to.y + to.height / 2 };
    const cam = this.camera;
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 1.5 / cam.scale;
    ctx.setLineDash([]);
    this._drawBezier(ctx, start, end);

    // 箭头
    if (cam.scale > 0.4) {
      const s = this.camera.worldToScreen(start.x, start.y);
      const e = this.camera.worldToScreen(end.x, end.y);
      const angle = Math.atan2(e.y - s.y, e.x - s.x);
      const arrowSize = 8 / cam.scale;
      const tipX = end.x - (arrowSize * 0.6) * Math.cos(angle);
      const tipY = end.y - (arrowSize * 0.6) * Math.sin(angle);
      ctx.fillStyle = '#3b82f6';
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(tipX - arrowSize * 0.5 * Math.cos(angle - Math.PI / 2), tipY - arrowSize * 0.5 * Math.sin(angle - Math.PI / 2));
      ctx.lineTo(tipX - arrowSize * 0.5 * Math.cos(angle + Math.PI / 2), tipY - arrowSize * 0.5 * Math.sin(angle + Math.PI / 2));
      ctx.closePath();
      ctx.fill();
    }
  }

  _drawBezier(ctx, start, end) {
    const dx = Math.max(60, Math.abs(end.x - start.x) * 0.5);
    const cam = this.camera;
    const s = this.camera.worldToScreen(start.x, start.y);
    const e = this.camera.worldToScreen(end.x, end.y);
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.bezierCurveTo(s.x + dx, s.y, e.x - dx, e.y, e.x, e.y);
    ctx.stroke();
  }

  _roundRect(ctx, x, y, w, h, r) {
    if (r < 0.5) {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  _typeLabel(type) {
    return ({
      text: '📝 文字',
      audio: '🎙️ 语音',
      image: '🖼️ 图片',
      video: '🎬 视频',
      chapter: '📑 章节',
    })[type] || '节点';
  }

  _truncateText(text, maxLines, maxWidth, ctx) {
    const lines = text.split('\n').slice(0, maxLines);
    return lines.map(line => {
      if (ctx.measureText(line).width <= maxWidth) return line;
      let lo = 0, hi = line.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ctx.measureText(line.slice(0, mid) + '…').width <= maxWidth) lo = mid + 1;
        else hi = mid;
      }
      return line.slice(0, Math.max(0, lo - 1)) + '…';
    }).join('\n');
  }

  // ---------- 缩略图 ----------

  _renderMinimap() {
    if (!this.minimapCtx) return;
    const ctx = this.minimapCtx;
    const cw = this.minimapCanvas.width / (window.devicePixelRatio || 1);
    const ch = this.minimapCanvas.height / (window.devicePixelRatio || 1);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(0, 0, cw, ch);

    if (this.nodes.size === 0) return;

    // 计算所有节点的范围
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const n of this.nodes.values()) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + n.width);
      maxY = Math.max(maxY, n.y + n.height);
    }
    const padding = 80;
    const w = maxX - minX + padding * 2;
    const h = maxY - minY + padding * 2;
    const scale = Math.min(cw / w, ch / h);
    const offX = (cw - (w * scale)) / 2 - (minX - padding) * scale;
    const offY = (ch - (h * scale)) / 2 - (minY - padding) * scale;

    // 节点
    ctx.fillStyle = '#3b82f6';
    for (const n of this.nodes.values()) {
      const x = n.x * scale + offX;
      const y = n.y * scale + offY;
      const w2 = Math.max(2, n.width * scale);
      const h2 = Math.max(2, n.height * scale);
      ctx.fillRect(x, y, w2, h2);
    }

    // 视口框
    const vb = this.camera.getViewportBounds();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      vb.left * scale + offX,
      vb.top * scale + offY,
      (vb.right - vb.left) * scale,
      (vb.bottom - vb.top) * scale,
    );
  }
}
