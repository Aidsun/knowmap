// ============================================
// KnowMap · Main Entry
// 视图控制器 - 把所有层连接起来
// 对应文档 3 层架构: UI / Logic / Data
// 移动端: 底部 Tab 栏 + 滑出侧边栏 + 手势操作
// ============================================

import { Repository } from './data/storage.js';
import { CanvasEngine } from './logic/canvas-engine.js';
import { OutlineSystem } from './logic/outline-system.js';
import { VoiceSystem } from './logic/voice-system.js';
import { AIEngine } from './logic/ai-engine.js';
import { enableTouch } from './logic/touch-controller.js';
import { StrokeLayer } from './logic/stroke-layer.js';
import { NodeTypes, NodeShapes, createNodeDefaults } from './data/schema.js';

class App {
  constructor() {
    this.repo = new Repository();
    this.canvas = null;
    this.outline = null;
    this.voice = null;
    this.ai = null;
    this.currentNode = null;
    this.connectMode = false;
    this.connectFrom = null;
    this.selectedTool = null;
    this.liveRecognizer = null;
    // 手绘笔迹
    this.penMode = false;
    this.strokeLayer = null;
    this.penColor = '#3b82f6';
    this.penWidth = 2;
  }

  async init() {
    await this.repo.init();

    // 初始化子系统
    this.canvas = new CanvasEngine(
      document.getElementById('canvas'),
      document.getElementById('canvas-overlay'),
      document.getElementById('minimap-canvas'),
    );
    // 启用移动端触摸手势
    enableTouch(this.canvas);

    this.outline = new OutlineSystem(this.repo);
    this.voice = new VoiceSystem();
    this.ai = new AIEngine(this.repo);

    // 初始化手绘笔迹层
    const canvasEl = document.getElementById('canvas');
    this.strokeLayer = new StrokeLayer(
      canvasEl,
      this.canvas.camera,
      () => this.currentNode,
      (node, stroke) => this._addStrokeToNode(node, stroke)
    );

    // 加载配置
    const settings = await this.repo.getAllSettings();
    this.ai.setConfig({
      url: settings.aiUrl || 'http://localhost:11434/v1',
      model: settings.aiModel || 'qwen2.5:7b',
      apiKey: settings.aiKey || '',
    });
    if (settings.theme) {
      document.documentElement.setAttribute('data-theme', settings.theme);
    }

    // 加载数据
    const [nodes, connections] = await Promise.all([
      this.repo.listNodes(),
      this.repo.listConnections(),
    ]);
    this.canvas.setNodes(nodes);
    this.canvas.setConnections(connections);
    await this.outline.load(nodes);

    // 首次空数据 - 注入示例
    if (nodes.length === 0) {
      await this._injectDemo();
    }

    // 事件绑定
    this._bindCanvasEvents();
    this._bindToolbar();
    this._bindMobileUI();
    this._bindOutline();
    this._bindContentPanel();
    this._bindAI();
    this._bindSearch();
    this._bindSettings();
    this._bindGlobalEvents();

    // 启动
    this.canvas.fitToAll();
    this._renderOutline();
    this._updateStatus();

    // 监听大纲变化
    this.outline.subscribe(() => this._renderOutline());

    console.log('[KnowMap] 已启动');
  }

  // ---------- 示例数据 (首次启动) ----------

  async _injectDemo() {
    const demo = [
      { type: NodeTypes.CHAPTER, x: -400, y: -200, w: 280, h: 70, title: '📚 计算机基础', content: '' },
      { type: NodeTypes.TEXT, x: -600, y: -50, w: 240, h: 140, title: '数据结构', content: '## 基础结构\n\n- 数组 / 链表\n- 栈 / 队列\n- 树 / 图\n- 哈希表' },
      { type: NodeTypes.TEXT, x: -300, y: -50, w: 240, h: 140, title: '算法', content: '## 经典算法\n\n- 排序 / 搜索\n- 动态规划\n- 贪心 / 分治\n- 回溯 / DFS' },
      { type: NodeTypes.TEXT, x: 0, y: -50, w: 240, h: 140, title: '系统设计', content: '## 核心概念\n\n- CAP 定理\n- 一致性哈希\n- 负载均衡\n- 消息队列' },
      { type: NodeTypes.CHAPTER, x: -400, y: 200, w: 280, h: 70, title: '🧠 AI & ML', content: '' },
      { type: NodeTypes.TEXT, x: -600, y: 360, w: 240, h: 140, title: '神经网络', content: '## 基础\n\n- 感知机 / MLP\n- CNN / RNN\n- Transformer\n- 注意力机制' },
      { type: NodeTypes.TEXT, x: -300, y: 360, w: 240, h: 140, title: 'LLM', content: '## 大语言模型\n\n- 预训练 / 微调\n- Prompt 工程\n- RAG\n- Agent' },
      { type: NodeTypes.TEXT, x: 0, y: 360, w: 240, h: 140, title: 'RAG 检索增强', content: '## 流程\n\n1. 文档切片\n2. 向量化\n3. 相似度检索\n4. 上下文拼接\n5. LLM 生成' },
    ];
    const nodes = demo.map((d, i) => createNodeDefaults({
      id: crypto.randomUUID(),
      type: d.type,
      x: d.x,
      y: d.y,
      width: d.w,
      height: d.h,
      title: d.title,
      content: d.content,
      createdAt: Date.now() + i,
    }));
    await this.repo.saveNodes(nodes);
    this.canvas.setNodes(nodes);
    await this.outline.load(nodes);
  }

  // ---------- 工具 ----------

  _isMobile() {
    return window.matchMedia('(max-width: 900px)').matches;
  }

  _closePanels() {
    document.getElementById('outline-panel').classList.remove('open');
    document.getElementById('content-panel').classList.remove('open');
    document.getElementById('ai-panel').classList.remove('open');
    document.getElementById('search-panel').classList.remove('open');
    document.getElementById('settings-panel').classList.remove('open');
    document.getElementById('overlay-mask').classList.remove('visible');
    document.querySelectorAll('.tab-item').forEach(t =>
      t.classList.toggle('active', t.dataset.tab === 'canvas'));
  }

  _openPanel(which) {
    if (which === 'outline') {
      document.getElementById('outline-panel').classList.add('open');
      document.getElementById('overlay-mask').classList.add('visible');
    } else if (which === 'content') {
      document.getElementById('content-panel').classList.add('open');
      document.getElementById('overlay-mask').classList.add('visible');
    } else if (which === 'ai') {
      document.getElementById('ai-panel').classList.add('open');
      this._addAIMessage('system', '知图笔记 AI · 输入问题, 我会基于你的笔记库回答');
      setTimeout(() => document.getElementById('ai-input').focus(), 80);
    } else if (which === 'search') {
      document.getElementById('search-panel').classList.add('open');
      setTimeout(() => document.getElementById('search-input').focus(), 80);
    } else if (which === 'settings') {
      document.getElementById('settings-panel').classList.add('open');
      this._loadSettingsIntoUI();
    }
  }

  // ---------- Canvas 事件 ----------

  _bindCanvasEvents() {
    this.canvas.onCanvasClick = async (x, y, options) => {
      if (options?.dblclick) {
        await this._createNodeAt(x, y, NodeTypes.TEXT);
      } else if (options?.rightclick) {
        if (options.nodeId) {
          const node = this.canvas.nodes.get(options.nodeId);
          if (node) this._showNodeMenu(node, options.screenX, options.screenY);
        }
      }
    };
    this.canvas.onNodeSelect = (node) => {
      this.currentNode = node;
      this._renderContentPanel();
      if (node && this._isMobile()) this._openPanel('content');
      if (node) this.outline.setSelected(node.id);
    };
    this.canvas.onNodeChange = async (nodes) => {
      await this.repo.saveNodes(nodes);
      this.outline.nodes = nodes;
    };
    this.canvas.onNodeDelete = async (id) => {
      await this.outline.removeNode(id);
      this.canvas.removeNode(id);
      this._updateStatus();
    };
    this.canvas.onConnectionCreate = async (conn) => {
      await this.repo.saveConnection(conn);
      this._updateStatus();
    };
    this.canvas.onViewportChange = () => {
      const scale = Math.round(this.canvas.camera.scale * 100);
      const badge = document.getElementById('zoom-badge');
      if (badge) badge.textContent = `${scale}%`;
    };
  }

  async _createNodeAt(x, y, type) {
    const node = createNodeDefaults({
      type,
      x: x - 120,
      y: y - 70,
      title: this._defaultTitle(type),
    });
    this.canvas.upsertNode(node);
    this.canvas.selectOnly(node.id);
    await this.repo.saveNode(node);
    this.outline.nodes = [...this.outline.nodes, node];
    await this._maybeAddToOutline(node);
    this._updateStatus();
    if (type === NodeTypes.TEXT) {
      this._editContent();
    }
    return node;
  }

  _defaultTitle(type) {
    return ({
      [NodeTypes.TEXT]: '新笔记',
      [NodeTypes.AUDIO]: '语音笔记',
      [NodeTypes.IMAGE]: '图片',
      [NodeTypes.VIDEO]: '视频',
      [NodeTypes.CHAPTER]: '新章节',
    })[type] || '节点';
  }

  async _maybeAddToOutline(node) {
    if (node.type === NodeTypes.CHAPTER) {
      const entries = this.outline.entries;
      const entry = {
        id: crypto.randomUUID(),
        nodeId: node.id,
        parentId: null,
        sortOrder: entries.filter(e => !e.parentId).length,
        isExpanded: 1,
      };
      this.outline.entries.push(entry);
      await this.repo.saveOutlineEntry(entry);
    }
    this.outline._emit();
  }

  // ---------- 工具栏（移动端：工具菜单 + 顶部 + 底部 Tab） ----------

  _bindToolbar() {
    // 工具菜单项
    document.querySelectorAll('.menu-item').forEach(item => {
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        document.getElementById('tool-menu').classList.remove('open');
        this._handleAction(item.dataset.action);
      });
    });
  }

  async _handleAction(action) {
    switch (action) {
      case 'add-text':
        await this._createNodeAt(this.canvas.camera.x, this.canvas.camera.y, NodeTypes.TEXT);
        break;
      case 'add-audio':
        await this._createNodeAt(this.canvas.camera.x, this.canvas.camera.y, NodeTypes.AUDIO);
        await this._startRecordingForNode();
        break;
      case 'add-image':
        document.getElementById('file-input').click();
        break;
      case 'add-chapter':
        await this._createNodeAt(this.canvas.camera.x, this.canvas.camera.y, NodeTypes.CHAPTER);
        break;
      case 'connect':
        this._toggleConnectMode();
        break;
      case 'pen-draw':
        this._togglePenMode();
        break;
      case 'shape-rect':
        this._setNodeShape(NodeShapes.RECT);
        break;
      case 'shape-rounded':
        this._setNodeShape(NodeShapes.ROUNDED);
        break;
      case 'shape-circle':
        this._setNodeShape(NodeShapes.CIRCLE);
        break;
      case 'shape-diamond':
        this._setNodeShape(NodeShapes.DIAMOND);
        break;
      case 'link-node':
        this._startLinkMode();
        break;
      case 'export-md':
        await this._exportMarkdown();
        break;
      case 'voice-record':
        this._toggleGlobalRecording();
        break;
      case 'ai-ask':
        this._openPanel('ai');
        break;
      case 'search':
        this._openPanel('search');
        break;
      case 'zoom-fit':
        this.canvas.fitToAll();
        break;
      case 'zoom-100':
        this.canvas.setZoom(1);
        break;
      case 'export':
        await this._exportJSON();
        break;
      case 'import':
        document.getElementById('json-input').click();
        break;
      case 'sync':
        this._toast('同步: 在设置中配置 WebDAV / 自建云后即可启用');
        break;
      case 'settings':
        this._openPanel('settings');
        break;
    }
  }

  _centerWorldX() { return this.canvas.camera.x; }
  _centerWorldY() { return this.canvas.camera.y; }

  _toggleConnectMode() {
    this.connectMode = !this.connectMode;
    document.querySelectorAll('.tool[data-action="connect"]').forEach(b => {
      b.classList.toggle('active', this.connectMode);
    });
    if (this.connectMode) {
      this.canvas.canvas.classList.add('connecting');
      this._toast('连线模式: 点选起点节点端口');
    } else {
      this.canvas.canvas.classList.remove('connecting');
    }
  }

  // ---------- 移动端 UI 绑定 ----------

  _bindMobileUI() {
    // 汉堡菜单 → 大纲
    document.getElementById('btn-outline').onclick = () => this._openPanel('outline');
    document.getElementById('btn-zoom-fit').onclick = () => this.canvas.fitToAll();
    document.getElementById('btn-ai-top').onclick = () => this._openPanel('ai');
    document.getElementById('btn-new-chapter').onclick = () => this._handleAction('add-chapter');

    // 侧边栏关闭
    document.getElementById('close-outline').onclick = () => this._closePanels();
    document.getElementById('close-content').onclick = () => this._closePanels();

    // 浮层关闭
    document.getElementById('close-ai').onclick = () => this._closePanels();
    document.getElementById('close-search').onclick = () => this._closePanels();
    document.getElementById('close-settings').onclick = () => this._closePanels();

    // 蒙版点击关闭
    document.getElementById('overlay-mask').onclick = () => this._closePanels();

    // 底部 Tab 栏
    document.querySelectorAll('.tab-item').forEach(tab => {
      tab.onclick = () => this._switchTab(tab.dataset.tab);
    });

    // 加号工具菜单
    const quickAdd = document.getElementById('quick-add');
    const toolMenu = document.getElementById('tool-menu');
    quickAdd.onclick = (e) => {
      e.stopPropagation();
      toolMenu.classList.toggle('open');
    };
    document.addEventListener('click', (e) => {
      if (!toolMenu.contains(e.target) && e.target !== quickAdd) {
        toolMenu.classList.remove('open');
      }
    });

    // 全局返回键（Android）关闭面板
    window.addEventListener('popstate', () => this._closePanels());
  }

  _switchTab(tab) {
    document.querySelectorAll('.tab-item').forEach(t =>
      t.classList.toggle('active', t.dataset.tab === tab));
    this._closePanels();
    if (tab === 'outline') this._openPanel('outline');
    else if (tab === 'ai') this._openPanel('ai');
    else if (tab === 'settings') this._openPanel('settings');
    // canvas: 已关闭所有
  }

  // ---------- 节点上下文菜单（长按） ----------

  _showNodeMenu(node, screenX, screenY) {
    const old = document.getElementById('km-context-menu');
    if (old) old.remove();

    const menu = document.createElement('div');
    menu.id = 'km-context-menu';
    Object.assign(menu.style, {
      position: 'fixed',
      left: Math.min(screenX || 100, window.innerWidth - 150) + 'px',
      top: Math.min(screenY || 100, window.innerHeight - 160) + 'px',
      background: 'var(--bg-elev)',
      border: '1px solid var(--border)',
      borderRadius: '12px',
      boxShadow: '0 8px 32px rgba(0,0,0,0.18)',
      zIndex: 600,
      overflow: 'hidden',
      minWidth: '130px',
    });

    const items = [
      { icon: '✏️', label: '编辑', act: 'edit' },
      { icon: '🔗', label: '连线', act: 'connect' },
      { icon: '🔗', label: '链接节点', act: 'link-node' },
      { icon: '▭', label: '形状·矩形', act: 'shape-rect' },
      { icon: '○', label: '形状·圆角', act: 'shape-rounded' },
      { icon: '◉', label: '形状·圆形', act: 'shape-circle' },
      { icon: '◇', label: '形状·菱形', act: 'shape-diamond' },
      { icon: '🗑️', label: '删除', act: 'delete' },
    ];
    items.forEach(it => {
      const b = document.createElement('button');
      b.textContent = `${it.icon} ${it.label}`;
      Object.assign(b.style, {
        display: 'block', width: '100%', textAlign: 'left',
        padding: '13px 16px', border: 'none', background: 'none',
        color: 'var(--text)', fontSize: '14px',
        borderBottom: '1px solid var(--border)',
      });
      b.onclick = () => {
        menu.remove();
        document.getElementById('overlay-mask').classList.remove('visible');
        if (it.act === 'edit') {
          this.canvas.selectOnly(node.id);
          this._openPanel('content');
          this._editContent();
        } else if (it.act === 'connect') {
          this.canvas.centerOn(node.x + node.width / 2, node.y + node.height / 2);
          this._toggleConnectMode();
        } else if (it.act === 'delete') {
          if (confirm('删除这个节点?')) this._deleteNode(node.id);
        } else {
          this._handleAction(it.act);
        }
      };
      menu.appendChild(b);
    });

    // 蒙版关闭
    const mask = document.getElementById('overlay-mask');
    mask.classList.add('visible');
    mask.onclick = () => {
      menu.remove();
      mask.classList.remove('visible');
      mask.onclick = () => this._closePanels();
    };

    document.body.appendChild(menu);
  }

  async _deleteNode(id) {
    const node = this.canvas.nodes.get(id);
    if (!node) return;
    this.canvas.removeNode(id);
    await this.repo.deleteNode(id);
    this.outline.nodes = this.outline.nodes.filter(n => n.id !== id);
    this.outline.entries = this.outline.entries.filter(e => e.nodeId !== id);
    this.currentNode = null;
    this._renderContentPanel();
    this._renderOutline();
    this._updateStatus();
  }

  // ---------- 手绘笔迹 ----------

  _togglePenMode() {
    this.penMode = !this.penMode;
    const canvas = document.getElementById('canvas');
    if (this.penMode) {
      this.strokeLayer.enable(this.penColor, this.penWidth);
      canvas.style.cursor = 'crosshair';
      // 工具菜单高亮
      document.querySelectorAll('[data-tool]').forEach(el => el.classList.remove('active'));
      const btn = document.querySelector('[data-action="pen-draw"]');
      if (btn) btn.classList.add('active');
    } else {
      this.strokeLayer.disable();
      canvas.style.cursor = 'default';
      const btn = document.querySelector('[data-action="pen-draw"]');
      if (btn) btn.classList.remove('active');
    }
  }

  _addStrokeToNode(node, stroke) {
    if (!node.strokes) node.strokes = [];
    node.strokes.push(stroke);
    this.canvas.upsertNode({ ...node });
    this.repo.saveNode(node).catch(console.error);
  }

  // ---------- 节点形状切换 ----------

  _setNodeShape(shape) {
    const sel = this.canvas.selectedIds;
    if (!sel.size) return;
    for (const id of sel) {
      const n = this.canvas.nodes.get(id);
      if (!n) continue;
      if (!n.style) n.style = {};
      n.style.shape = shape;
      this.canvas.upsertNode({ ...n });
      this.repo.saveNode(n).catch(console.error);
    }
    this._renderContentPanel();
  }

  // ---------- 双向链接 ----------

  _startLinkMode() {
    const sel = [...this.canvas.selectedIds];
    if (!sel.length) return;
    const fromId = sel[0];
    const fromNode = this.canvas.nodes.get(fromId);
    if (!fromNode) return;

    this._toast('点击另一个节点完成链接');

    // 监听画布点击，找到另一个节点
    const handler = (wx, wy) => {
      const hit = this.canvas._hitTest(wx, wy);
      if (hit?.type === 'node' && hit.nodeId !== fromId) {
        const toId = hit.nodeId;
        // 添加双向链接
        if (!fromNode.links) fromNode.links = [];
        if (!fromNode.links.includes(toId)) fromNode.links.push(toId);
        const toNode = this.canvas.nodes.get(toId);
        if (toNode) {
          if (!toNode.links) toNode.links = [];
          if (!toNode.links.includes(fromId)) toNode.links.push(fromId);
          this.canvas.upsertNode({ ...toNode });
          this.repo.saveNode(toNode).catch(console.error);
        }
        this.canvas.upsertNode({ ...fromNode });
        this.repo.saveNode(fromNode).catch(console.error);
        this._toast('链接已建立');
      }
      document.getElementById('canvas').removeEventListener('click', onClick);
    };
    const onClick = (e) => {
      const rect = document.getElementById('canvas').getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const { x, y } = this.canvas.camera.screenToWorld(sx, sy);
      handler(x, y);
    };
    document.getElementById('canvas').addEventListener('click', onClick);
    // 超时取消
    setTimeout(() => {
      document.getElementById('canvas').removeEventListener('click', onClick);
    }, 10000);
  }

  // ---------- Markdown 导出 ----------

  async _exportMarkdown() {
    const nodes = [...this.canvas.nodes.values()];
    const connections = [...this.canvas.connections.values()];
    const out = ['# KnowMap 导出\n'];
    const map = {};
    nodes.forEach(n => { map[n.id] = n.title || '(无标题)'; });

    // 按类型分组
    const chapters = nodes.filter(n => n.type === NodeTypes.CHAPTER);
    const others = nodes.filter(n => n.type !== NodeTypes.CHAPTER);

    if (chapters.length) {
      out.push('## 章节\n');
      chapters.forEach(c => {
        out.push(`### ${this.escape(c.title || '未命名')}\n`);
        if (c.content) out.push(this.escape(c.content) + '\n');
        if (c.links?.length) {
          out.push('**链接:** ' + c.links.map(l => map[l] || l).join(', ') + '\n');
        }
        out.push('\n');
      });
    }

    out.push('## 笔记\n');
    others.forEach(n => {
      out.push(`### ${this.escape(n.title || '未命名')}\n`);
      if (n.content) out.push(this.escape(n.content) + '\n');
      if (n.links?.length) {
        out.push('**链接:** ' + n.links.map(l => `[${map[l] || l}](#${(map[l]||'').trim()})`).join(' ') + '\n');
      }
      out.push('\n');
    });

    if (connections.length) {
      out.push('## 连线\n');
      connections.forEach(c => {
        const from = map[c.from] || c.from;
        const to = map[c.to] || c.to;
        out.push(`- [${from}] → [${to}]\n`);
      });
    }

    const blob = new Blob([out.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'knowmap-export.md';
    a.click();
    URL.revokeObjectURL(url);
    this._toast('Markdown 已导出');
  }


  // ---------- 录音 ----------

  async _toggleGlobalRecording() {
    if (this.voice.isRecording) {
      this.voice.stop();
      document.getElementById('recording-indicator').classList.add('hidden');
    } else {
      try {
        const support = VoiceSystem.checkSupport();
        if (!support.ok) {
          this._toast(support.reason);
          return;
        }
        await this.voice.start();
        this.voice.onTick = (ms) => {
          document.getElementById('rec-time').textContent = this.voice.format(ms);
        };
        this.voice.onStop = async (data) => {
          document.getElementById('recording-indicator').classList.add('hidden');
          await this._saveRecordedAudio(data);
        };
        document.getElementById('recording-indicator').classList.remove('hidden');
        document.getElementById('rec-stop').onclick = () => this.voice.stop();
      } catch (err) {
        this._toast('无法开始录音: ' + err.message);
      }
    }
  }

  async _startRecordingForNode() {
    if (this.voice.isRecording) {
      this.voice.stop();
      return;
    }
    try {
      await this.voice.start();
      this.voice.onStop = async (data) => {
        if (this.currentNode?.type === NodeTypes.AUDIO) {
          this.currentNode.content = data.base64;
          this.currentNode.contentPath = data.base64;
          await this.repo.saveNode(this.currentNode);
          this.canvas.upsertNode(this.currentNode);
        }
      };
    } catch (err) {
      this._toast('录音失败: ' + err.message);
    }
  }

  async _saveRecordedAudio(data) {
    const node = createNodeDefaults({
      type: NodeTypes.AUDIO,
      x: this.canvas.camera.x - 100,
      y: this.canvas.camera.y - 50,
      width: 280,
      height: 120,
      title: '录音 ' + this.voice.format(data.duration),
      content: data.base64,
      contentPath: data.base64,
    });
    this.canvas.upsertNode(node);
    this.canvas.selectOnly(node.id);
    await this.repo.saveNode(node);
    this.outline.nodes = [...this.outline.nodes, node];
    await this._maybeAddToOutline(node);
    this._updateStatus();
  }

  // ---------- 大纲 ----------

  _bindOutline() {
    document.getElementById('outline-tree').addEventListener('click', (e) => {
      const itemEl = e.target.closest('.outline-item');
      if (!itemEl) return;
      const id = itemEl.dataset.id;
      const isChapter = itemEl.dataset.chapter === 'yes';
      const nodeId = itemEl.dataset.node;

      if (e.target.closest('.caret') && itemEl.classList.contains('has-children')) {
        this.outline.toggleExpand(id);
        return;
      }

      if (nodeId) {
        const node = this.outline.nodes.find(n => n.id === nodeId);
        if (node) {
          this.canvas.centerOn(node.x + node.width / 2, node.y + node.height / 2);
          this.canvas.selectOnly(nodeId);
          this.canvas.setZoom(1.5);
          if (this._isMobile()) this._closePanels();
        }
      }
    });
  }

  _renderOutline() {
    const tree = this.outline.getTree();
    const container = document.getElementById('outline-tree');
    container.innerHTML = '';
    container.appendChild(this._renderOutlineItems(tree));
  }

  _renderOutlineItems(items) {
    const frag = document.createDocumentFragment();
    for (const item of items) {
      const el = document.createElement('div');
      const isChapter = item.node?.type === NodeTypes.CHAPTER;
      const isVirtual = !item.node;
      const hasChildren = item.children.length > 0;
      const isExpanded = item.isExpanded === 1;
      el.className = 'outline-item';
      if (hasChildren) el.classList.add('has-children');
      if (isExpanded) el.classList.add('expanded');
      if (this.currentNode?.id === item.nodeId) el.classList.add('active');
      el.dataset.id = item.id;
      if (item.nodeId) el.dataset.node = item.nodeId;
      el.dataset.chapter = isChapter ? 'yes' : 'no';

      const caret = document.createElement('span');
      caret.className = 'caret';
      caret.textContent = hasChildren ? '▶' : '·';
      el.appendChild(caret);

      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.textContent = isChapter ? '📑' : isVirtual ? '📁' : (this._typeIcon(item.node?.type));
      el.appendChild(icon);

      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = item.node?.title || item.label || '节点';
      el.appendChild(label);

      frag.appendChild(el);

      if (hasChildren) {
        const childWrap = document.createElement('div');
        childWrap.className = 'outline-children' + (isExpanded ? '' : ' collapsed');
        childWrap.appendChild(this._renderOutlineItems(item.children));
        frag.appendChild(childWrap);
      }
    }
    return frag;
  }

  _typeIcon(type) {
    return ({
      text: '📝',
      audio: '🎙️',
      image: '🖼️',
      video: '🎬',
      chapter: '📑',
    })[type] || '📄';
  }

  // ---------- 内容面板 ----------

  _bindContentPanel() {
    document.getElementById('content-body').addEventListener('input', (e) => {
      if (!this.currentNode) return;
      const target = e.target;
      if (target.dataset.field === 'title') {
        this.currentNode.title = target.value;
      } else if (target.dataset.field === 'content') {
        this.currentNode.content = target.value;
      }
      this._saveCurrentNode();
    });
  }

  _renderContentPanel() {
    const titleEl = document.getElementById('content-title');
    const body = document.getElementById('content-body');
    if (!this.currentNode) {
      titleEl.textContent = '未选择节点';
      body.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">👆</div>
          <p>双击空白处创建节点</p>
          <p class="hint">或拖动节点边缘与其他节点连接</p>
        </div>`;
      return;
    }
    const n = this.currentNode;
    titleEl.textContent = n.title || '(无标题)';

    let body_html = '';
    if (n.type === NodeTypes.IMAGE) {
      body_html = `
        <div class="editor-tabs">
          <button class="editor-tab active" data-tab="preview">预览</button>
          <button class="editor-tab" data-tab="info">信息</button>
        </div>
        <img src="${n.contentPath || n.content}" style="max-width:100%; border-radius:6px;" />
        <input class="editor-title" data-field="title" value="${this.escape(n.title)}" placeholder="标题" />
      `;
    } else if (n.type === NodeTypes.AUDIO) {
      body_html = `
        <input class="editor-title" data-field="title" value="${this.escape(n.title)}" placeholder="标题" />
        <audio controls src="${n.contentPath || n.content}" style="width:100%; margin-top:8px;"></audio>
        <div class="editor-tabs" style="margin-top:12px;">
          <button class="editor-tab active" data-tab="text">转写文字</button>
        </div>
        <textarea class="editor-content" data-field="content" placeholder="语音转写文字...">${this.escape(n.content || '')}</textarea>
      `;
    } else {
      body_html = `
        <input class="editor-title" data-field="title" value="${this.escape(n.title)}" placeholder="标题" />
        <div class="editor-tabs">
          <button class="editor-tab active" data-tab="markdown">Markdown</button>
          <button class="editor-tab" data-tab="preview">预览</button>
        </div>
        <textarea class="editor-content" data-field="content" placeholder="写点什么... 支持 Markdown 语法">${this.escape(n.content || '')}</textarea>
      `;
    }

    // 回链展示
    let backlinksHtml = '';
    if (n.links?.length) {
      const backlinks = n.links
        .map(lid => this.canvas.nodes.get(lid))
        .filter(Boolean)
        .map(ln => `<span class="backlink-chip" data-goto="${ln.id}">${this.escape(ln.title || '未命名')}</span>`)
        .join('');
      backlinksHtml = `
        <div style="margin-top:12px;">
          <div style="font-size:11px;color:var(--text-muted);margin-bottom:6px;">🔗 链接</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">${backlinks}</div>
        </div>`;
    }

    // 形状选择
    const currentShape = n.style?.shape || NodeShapes.ROUNDED;
    const shapeOptions = [
      { val: NodeShapes.RECT, label: '矩形' },
      { val: NodeShapes.ROUNDED, label: '圆角' },
      { val: NodeShapes.CIRCLE, label: '圆形' },
      { val: NodeShapes.DIAMOND, label: '菱形' },
    ];
    const shapeHtml = shapeOptions.map(s =>
      `<button class="shape-btn ${currentShape === s.val ? 'active' : ''}" data-shape="${s.val}">${s.label}</button>`
    ).join('');

    body.innerHTML = `
      <div class="content-actions">
        <button class="icon-btn-sm" data-action="goto" title="跳转画布">📍</button>
        <button class="icon-btn-sm" data-action="ai-link" title="AI 关联">🔗</button>
        <button class="icon-btn-sm" data-action="link-node" title="链接节点">🔗+</button>
        <button class="icon-btn-sm" data-action="export-md" title="导出 Markdown">📤</button>
        <button class="icon-btn-sm" data-action="delete" title="删除">🗑️</button>
      </div>
      <div class="shape-selector">${shapeHtml}</div>
      ${backlinksHtml}
      ${body_html}
    `;
    this._bindContentActions();
  }

  _bindContentActions() {
    const body = document.getElementById('content-body');
    body.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', (e) => this._handleContentAction(btn.dataset.action));
    });
    body.querySelectorAll('.editor-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        body.querySelectorAll('.editor-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
      });
    });
    // 形状切换
    body.querySelectorAll('.shape-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this._setNodeShape(parseInt(btn.dataset.shape));
        body.querySelectorAll('.shape-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });
    // 回链点击跳转
    body.querySelectorAll('.backlink-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const nid = chip.dataset.goto;
        const n = this.canvas.nodes.get(nid);
        if (n) {
          this.canvas.selectOnly(n.id);
          this.currentNode = n;
          this.canvas.centerOn(n.x + n.width / 2, n.y + n.height / 2);
          this._renderContentPanel();
        }
      });
    });
  }

  async _handleContentAction(action) {
    if (action === 'goto') {
      if (this.currentNode) {
        this.canvas.centerOn(this.currentNode.x + this.currentNode.width / 2, this.currentNode.y + this.currentNode.height / 2);
        this.canvas.setZoom(1.5);
      }
    } else if (action === 'delete') {
      if (this.currentNode && confirm('删除这个节点?')) {
        await this._deleteNode(this.currentNode.id);
      }
    } else if (action === 'ai-link') {
      this._openPanel('ai');
      document.getElementById('ai-input').value = `关于「${this.currentNode.title}」`;
      document.getElementById('ai-input').focus();
    }
  }

  _saveCurrentNode() {
    if (!this.currentNode) return;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(async () => {
      await this.repo.saveNode(this.currentNode);
      this.canvas.upsertNode({ ...this.currentNode });
    }, 300);
  }

  _editContent() {
    setTimeout(() => {
      const el = document.querySelector('#content-body textarea');
      el?.focus();
    }, 80);
  }

  // ---------- AI 面板 ----------

  _bindAI() {
    document.getElementById('ai-send').addEventListener('click', () => this._sendAI());
    document.getElementById('ai-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this._sendAI();
    });
  }

  _addAIMessage(role, text, refs = null) {
    const div = document.createElement('div');
    div.className = `ai-msg ${role}`;
    const refHtml = refs?.length
      ? '<div style="margin-top:6px;">' + refs.map(r => `<span class="ref" data-node="${r.nodeId}">[${r.index}] ${this.escape(r.node.title || '未命名')}</span>`).join('') + '</div>'
      : '';
    div.innerHTML = this.formatMarkdown(text) + refHtml;
    div.querySelectorAll('.ref').forEach(el => {
      el.addEventListener('click', () => {
        const nodeId = el.dataset.node;
        const node = this.outline.nodes.find(n => n.id === nodeId);
        if (node) {
          this.canvas.centerOn(node.x + node.width / 2, node.y + node.height / 2);
          this.canvas.selectOnly(nodeId);
          this.canvas.setZoom(1.5);
        }
      });
    });
    document.getElementById('ai-messages').appendChild(div);
    document.getElementById('ai-messages').scrollTop = 999999;
  }

  async _sendAI() {
    const input = document.getElementById('ai-input');
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    this._addAIMessage('user', q);
    const msgEl = document.createElement('div');
    msgEl.className = 'ai-msg assistant';
    msgEl.textContent = '思考中...';
    document.getElementById('ai-messages').appendChild(msgEl);
    document.getElementById('ai-messages').scrollTop = 999999;

    try {
      const result = await this.ai.ask(q);
      msgEl.innerHTML = this.formatMarkdown(result.answer) +
        (result.references.length
          ? '<div style="margin-top:6px;">' + result.references.map(r => `<span class="ref" data-node="${r.nodeId}">[${r.index}] ${this.escape(r.node.title || '未命名')}</span>`).join('') + '</div>'
          : '');
      msgEl.querySelectorAll('.ref').forEach(el => {
        el.addEventListener('click', () => {
          const nodeId = el.dataset.node;
          const node = this.outline.nodes.find(n => n.id === nodeId);
          if (node) {
            this.canvas.centerOn(node.x + node.width / 2, node.y + node.height / 2);
            this.canvas.selectOnly(nodeId);
            this.canvas.setZoom(1.5);
          }
        });
      });
    } catch (err) {
      msgEl.textContent = '⚠️ 出错了: ' + err.message + '\n\n请检查 AI 服务是否可访问 (设置中可配置)';
    }
  }

  // ---------- 搜索 ----------

  _bindSearch() {
    let searchTimer;
    document.getElementById('search-input').addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      const q = e.target.value;
      searchTimer = setTimeout(() => this._doSearch(q), 200);
    });
  }

  async _doSearch(query) {
    const container = document.getElementById('search-results');
    if (!query.trim()) {
      container.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-mute);font-size:12px;">输入关键词开始搜索</div>';
      return;
    }
    const chunks = await this.ai.searchRelevantChunks(query, { topK: 8 });
    if (chunks.length === 0) {
      container.innerHTML = '<div style="padding:12px; color:var(--text-mute); text-align:center;">无匹配</div>';
      return;
    }
    container.innerHTML = chunks.map(c => `
      <div class="search-item" data-node="${c.nodeId}">
        <div class="title">${this.escape(c.node.title || '未命名')}</div>
        <div class="snippet">${this.highlight(c.content, query)}</div>
      </div>
    `).join('');
    container.querySelectorAll('.search-item').forEach(el => {
      el.addEventListener('click', () => {
        const nodeId = el.dataset.node;
        const node = this.outline.nodes.find(n => n.id === nodeId);
        if (node) {
          this.canvas.centerOn(node.x + node.width / 2, node.y + node.height / 2);
          this.canvas.selectOnly(nodeId);
          this.canvas.setZoom(1.5);
          this._closePanels();
        }
      });
    });
  }

  // ---------- 设置 ----------

  _bindSettings() {
    document.getElementById('setting-save').addEventListener('click', async () => {
      const aiUrl = document.getElementById('setting-ai-url').value;
      const aiModel = document.getElementById('setting-ai-model').value;
      const aiKey = document.getElementById('setting-ai-key').value;
      const theme = document.getElementById('setting-theme').value;
      await this.repo.setSetting('aiUrl', aiUrl);
      await this.repo.setSetting('aiModel', aiModel);
      await this.repo.setSetting('aiKey', aiKey);
      await this.repo.setSetting('theme', theme);
      this.ai.setConfig({ url: aiUrl, model: aiModel, apiKey: aiKey });
      document.documentElement.setAttribute('data-theme', theme);
      this._toast('设置已保存');
      this._closePanels();
    });
  }

  async _loadSettingsIntoUI() {
    const settings = await this.repo.getAllSettings();
    document.getElementById('setting-ai-url').value = settings.aiUrl || this.ai.config.url;
    document.getElementById('setting-ai-model').value = settings.aiModel || this.ai.config.model;
    document.getElementById('setting-ai-key').value = settings.aiKey || '';
    document.getElementById('setting-theme').value = settings.theme || 'light';
  }

  // ---------- 全局事件 ----------

  _bindGlobalEvents() {
    document.getElementById('file-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const isVideo = file.type.startsWith('video/');
        const node = createNodeDefaults({
          type: isVideo ? NodeTypes.VIDEO : NodeTypes.IMAGE,
          x: this.canvas.camera.x - 100,
          y: this.canvas.camera.y - 100,
          width: 280,
          height: 200,
          title: file.name,
          content: reader.result,
          contentPath: reader.result,
        });
        this.canvas.upsertNode(node);
        this.canvas.selectOnly(node.id);
        await this.repo.saveNode(node);
        this.outline.nodes = [...this.outline.nodes, node];
        await this._maybeAddToOutline(node);
        this._updateStatus();
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    document.getElementById('json-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const data = JSON.parse(reader.result);
          if (confirm('导入将覆盖现有数据! 继续?')) {
            await this.repo.importAll(data, 'replace');
            location.reload();
          }
        } catch (err) {
          this._toast('导入失败: ' + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });
  }

  async _exportJSON() {
    const data = await this.repo.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `knowmap-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---------- 状态 ----------

  _updateStatus() {
    const nodeCount = this.canvas.nodes.size;
    const connCount = this.canvas.connections.size;
    document.getElementById('status-stats').textContent =
      `${nodeCount} 节点 · ${connCount} 连线`;
  }

  _toast(msg) {
    const t = document.createElement('div');
    t.textContent = msg;
    Object.assign(t.style, {
      position: 'fixed',
      bottom: 'calc(72px + env(safe-area-inset-bottom))',
      left: '50%',
      transform: 'translateX(-50%)',
      background: 'var(--bg-elev)',
      color: 'var(--text)',
      padding: '10px 18px',
      borderRadius: '20px',
      boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
      zIndex: 999,
      fontSize: '13px',
      maxWidth: '80vw',
      textAlign: 'center',
    });
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  // ---------- 工具 ----------

  escape(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  highlight(text, query) {
    const escaped = this.escape(text);
    const qEscaped = this.escape(query);
    return escaped.replace(new RegExp(qEscaped, 'gi'), m => `<mark>${m}</mark>`);
  }

  formatMarkdown(text) {
    if (!text) return '';
    let html = this.escape(text);
    html = html.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
    html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
    html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    html = html.replace(/^- (.+)$/gm, '• $1');
    html = html.replace(/\n/g, '<br/>');
    return html;
  }
}

// 启动
window.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init().catch(err => {
    console.error('启动失败:', err);
    document.body.innerHTML = `<div style="padding:40px;color:#ef4444">
      <h2>启动失败</h2>
      <pre>${err.stack || err.message}</pre>
    </div>`;
  });
  window.app = app;
});
