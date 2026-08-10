// ============================================
// KnowMap · Stroke Layer
// 手绘笔迹层 - 节点内自由绘画
// ============================================

export class StrokeLayer {
  constructor(canvas, camera, getSelectedNode, onStrokeComplete) {
    this.ctx = canvas.getContext('2d');
    this.camera = camera;
    this.getSelectedNode = getSelectedNode;
    this.onStrokeComplete = onStrokeComplete; // (node, stroke) => void

    this.active = false;       // pen 模式是否开启
    this.currentStroke = null;  // 当前绘制中的笔迹
    this.penColor = '#3b82f6';
    this.penWidth = 2;

    this._bindEvents(canvas);
  }

  _bindEvents(canvas) {
    // PC 鼠标
    canvas.addEventListener('mousedown', e => this._onDown(e));
    canvas.addEventListener('mousemove', e => this._onMove(e));
    canvas.addEventListener('mouseup', e => this._onUp(e));
    canvas.addEventListener('mouseleave', e => this._onUp(e));

    // 移动端触摸
    canvas.addEventListener('touchstart', e => this._onDown(e), { passive: false });
    canvas.addEventListener('touchmove', e => this._onMove(e), { passive: false });
    canvas.addEventListener('touchend', e => this._onUp(e));
  }

  _worldXY(e) {
    const rect = this.ctx.canvas.getBoundingClientRect();
    const sx = (e.clientX ?? e.touches?.[0]?.clientX) - rect.left;
    const sy = (e.clientY ?? e.touches?.[0]?.clientY) - rect.top;
    return this.camera.screenToWorld(sx, sy);
  }

  _onDown(e) {
    if (!this.active) return;
    e.preventDefault?.();
    const { x, y } = this._worldXY(e);
    this.currentStroke = { points: [{ x, y }], color: this.penColor, lineWidth: this.penWidth };
    this.ctx.canvas.dispatchEvent(new CustomEvent('km:strokestart', { detail: { x, y } }));
  }

  _onMove(e) {
    if (!this.active || !this.currentStroke) return;
    e.preventDefault?.();
    const { x, y } = this._worldXY(e);
    this.currentStroke.points.push({ x, y });

    // 实时绘制（当前帧预览）
    this._renderLiveStroke(this.currentStroke, this.camera);
    this.ctx.canvas.dispatchEvent(new CustomEvent('km:strokemove', { detail: { x, y } }));
  }

  _onUp(e) {
    if (!this.active || !this.currentStroke) return;
    const node = this.getSelectedNode();
    if (node && this.currentStroke.points.length > 1) {
      this.onStrokeComplete(node, { ...this.currentStroke });
    }
    this.currentStroke = null;
    this.ctx.canvas.dispatchEvent(new CustomEvent('km:strokeend'));
  }

  /** 实时预览当前笔画（在世界坐标绘制） */
  _renderLiveStroke(stroke, cam) {
    const ctx = this.ctx;
    const pos = cam.worldToScreen(stroke.points[0].x, stroke.points[0].y);
    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.lineWidth = stroke.lineWidth * cam.scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
    const pts = stroke.points;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = cam.worldToScreen(pts[i].x, pts[i].y);
      const nx = cam.worldToScreen(pts[i + 1].x, pts[i + 1].y);
      ctx.quadraticCurveTo(p.x, p.y, (p.x + nx.x) / 2, (p.y + nx.y) / 2);
    }
    if (pts.length > 1) {
      const last = cam.worldToScreen(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  enable(color, width) {
    this.active = true;
    this.penColor = color || '#3b82f6';
    this.penWidth = width || 2;
  }

  disable() {
    this.active = false;
    this.currentStroke = null;
  }
}
