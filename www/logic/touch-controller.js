// ============================================
// KnowMap · Touch Controller
// 移动端手势层 - 为 CanvasEngine 附加触摸交互
// 设计: 通过组合而非修改 CanvasEngine 核心
// 手势:
//   单指拖动  → 平移画布 / 拖动节点
//   双指捏合  → 以中点为锚缩放
//   双击空白  → 创建文字节点 (由 UI 层决定类型)
//   长按节点  → 选中 + 弹出上下文菜单
//   单击节点  → 选中
//   单击空白  → 取消选中
// ============================================

/**
 * 为 CanvasEngine 实例启用触摸支持
 * @param {import('./canvas-engine.js').CanvasEngine} engine
 */
export function enableTouch(engine) {
  const canvas = engine.canvas;

  const state = {
    mode: null,            // 'pan' | 'node' | 'pinch' | 'ignored'
    lastX: 0, lastY: 0,
    startX: 0, startY: 0,
    startTime: 0,
    moved: false,
    nodeId: null,
    nodeStartPos: null,
    startWorld: null,
    pinchStartDist: 0,
    pinchStartScale: 1,
    lastTapTime: 0,
    longPressTimer: null,
    startClientX: 0,
    startClientY: 0,
  };

  const rect = () => canvas.getBoundingClientRect();

  function touchPos(t) {
    const r = rect();
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  }

  function dist(a, b) {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  function mid(a, b) {
    const r = rect();
    return {
      x: (a.clientX + b.clientX) / 2 - r.left,
      y: (a.clientY + b.clientY) / 2 - r.top,
    };
  }

  function clearLongPress() {
    if (state.longPressTimer) {
      clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
  }

  function onTouchStart(e) {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      const p = touchPos(t);
      state.mode = 'pan';
      state.lastX = p.x;
      state.lastY = p.y;
      state.startX = p.x;
      state.startY = p.y;
      state.startTime = Date.now();
      state.moved = false;
      state.startClientX = t.clientX;
      state.startClientY = t.clientY;

      const world = engine.camera.screenToWorld(p.x, p.y);
      const hit = engine._hitTest(world.x, world.y);
      state.nodeId = hit && hit.type === 'node' ? hit.nodeId : null;

      // 双击检测（300ms 内）
      const now = Date.now();
      if (now - state.lastTapTime < 300 && !hit) {
        e.preventDefault();
        engine.onCanvasClick(world.x, world.y, { dblclick: true });
        state.mode = 'ignored';
        state.lastTapTime = 0;
        return;
      }
      state.lastTapTime = now;

      // 长按检测（500ms 不动 → 菜单）
      clearLongPress();
      state.longPressTimer = setTimeout(() => {
        if (!state.moved && state.mode === 'pan') {
          if (state.nodeId) {
            engine.selectOnly(state.nodeId);
            engine.onCanvasClick(world.x, world.y, {
              rightclick: true,
              nodeId: state.nodeId,
              screenX: state.startClientX,
              screenY: state.startClientY,
            });
          } else {
            engine.onCanvasClick(world.x, world.y, {
              rightclick: true,
              screenX: state.startClientX,
              screenY: state.startClientY,
            });
          }
          state.mode = 'ignored';
        }
      }, 500);

      if (state.nodeId) {
        const node = engine.nodes.get(state.nodeId);
        if (!engine.selectedIds.has(state.nodeId)) {
          engine.selectOnly(state.nodeId);
        }
        state.mode = 'node';
        state.nodeStartPos = { x: node.x, y: node.y };
        state.startWorld = world;
      } else {
        engine.selectOnly(null);
      }
    } else if (e.touches.length === 2) {
      clearLongPress();
      state.mode = 'pinch';
      state.pinchStartDist = dist(e.touches[0], e.touches[1]);
      state.pinchStartScale = engine.camera.scale;
    }
    e.preventDefault();
  }

  function onTouchMove(e) {
    e.preventDefault();
    if (state.mode === 'ignored') return;

    if (state.mode === 'pan' && e.touches.length === 1) {
      const p = touchPos(e.touches[0]);
      const dx = p.x - state.lastX;
      const dy = p.y - state.lastY;
      if (Math.abs(p.x - state.startX) > 8 || Math.abs(p.y - state.startY) > 8) {
        state.moved = true;
        clearLongPress();
      }
      state.lastX = p.x;
      state.lastY = p.y;
      engine.camera.pan(dx, dy);
      engine.dirty = true;
      engine.onViewportChange();
    } else if (state.mode === 'node' && e.touches.length === 1) {
      const p = touchPos(e.touches[0]);
      const world = engine.camera.screenToWorld(p.x, p.y);
      const node = engine.nodes.get(state.nodeId);
      if (node) {
        node.x = state.nodeStartPos.x + (world.x - state.startWorld.x);
        node.y = state.nodeStartPos.y + (world.y - state.startWorld.y);
        engine.dirty = true;
      }
      state.moved = true;
      clearLongPress();
    } else if (state.mode === 'pinch' && e.touches.length === 2) {
      const d = dist(e.touches[0], e.touches[1]);
      const m = mid(e.touches[0], e.touches[1]);
      const factor = d / (state.pinchStartDist || 1);
      const target = Math.max(0.1, Math.min(10, state.pinchStartScale * factor));
      engine.camera.zoomAt(m.x, m.y, target / engine.camera.scale);
      engine.dirty = true;
      engine.onViewportChange();
    }
  }

  function onTouchEnd(e) {
    clearLongPress();
    if (state.mode === 'node') {
      engine.onNodeChange([...engine.nodes.values()]);
    }
    if (e.touches.length === 1) {
      // 双指松开一指 → 用剩余手指继续平移
      const p = touchPos(e.touches[0]);
      state.mode = 'pan';
      state.lastX = p.x;
      state.lastY = p.y;
      state.startX = p.x;
      state.startY = p.y;
      state.moved = true; // 防止误触发点击
    } else if (e.touches.length === 0) {
      state.mode = null;
    }
    e.preventDefault();
  }

  canvas.addEventListener('touchstart', onTouchStart, { passive: false });
  canvas.addEventListener('touchmove', onTouchMove, { passive: false });
  canvas.addEventListener('touchend', onTouchEnd, { passive: false });
  canvas.addEventListener('touchcancel', onTouchEnd, { passive: false });

  return () => {
    canvas.removeEventListener('touchstart', onTouchStart);
    canvas.removeEventListener('touchmove', onTouchMove);
    canvas.removeEventListener('touchend', onTouchEnd);
    canvas.removeEventListener('touchcancel', onTouchEnd);
  };
}
