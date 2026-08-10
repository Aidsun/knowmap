// ============================================
// KnowMap · Outline System
// 逻辑层 - 大纲管理
// 功能: 树形层级、按章节归类、折叠/展开、搜索过滤
// 对应文档 3.4 大纲系统
// ============================================

import { NodeTypes } from '../data/schema.js';

export class OutlineSystem {
  constructor(repository) {
    this.repo = repository;
    this.nodes = [];           // 节点列表
    this.entries = [];         // 大纲条目
    this.selectedNodeId = null;
    this.expandedIds = new Set();
    this._listeners = new Set();
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit() {
    for (const fn of this._listeners) fn(this);
  }

  async load(nodes) {
    this.nodes = nodes;
    this.entries = await this.repo.listOutline();
    // 第一次使用时: 自动构建初始大纲
    if (this.entries.length === 0 && nodes.length > 0) {
      this.entries = this._buildInitialOutline(nodes);
      await this.repo.saveOutlineEntries(this.entries);
    } else {
      // 同步: 移除已不存在的节点
      const nodeIds = new Set(nodes.map(n => n.id));
      this.entries = this.entries.filter(e => e.nodeId === null || nodeIds.has(e.nodeId));
    }
    this._emit();
  }

  /**
   * 首次加载或没有现存大纲时:
   *  - 把 chapter 节点作为根
   *  - 按章节归类其他节点
   */
  _buildInitialOutline(nodes) {
    const entries = [];
    const chapters = nodes.filter(n => n.type === NodeTypes.CHAPTER);
    const others = nodes.filter(n => n.type !== NodeTypes.CHAPTER);

    if (chapters.length === 0) {
      // 没有章节 - 创建默认根
      entries.push({
        id: crypto.randomUUID(),
        nodeId: null,
        parentId: null,
        sortOrder: 0,
        label: '默认',
        isExpanded: 1,
      });
      const rootId = entries[0].id;
      for (let i = 0; i < others.length; i++) {
        entries.push({
          id: crypto.randomUUID(),
          nodeId: others[i].id,
          parentId: rootId,
          sortOrder: i,
          isExpanded: 1,
        });
      }
    } else {
      // 章节节点
      for (let i = 0; i < chapters.length; i++) {
        entries.push({
          id: crypto.randomUUID(),
          nodeId: chapters[i].id,
          parentId: null,
          sortOrder: i,
          isExpanded: 1,
        });
      }
      // 找到距离每个非章节节点最近的章节
      const rootId = entries[0]?.id;
      for (const n of others) {
        const containingChapter = this._findContainingChapter(n, chapters);
        entries.push({
          id: crypto.randomUUID(),
          nodeId: n.id,
          parentId: containingChapter?.id || rootId,
          sortOrder: 0,
          isExpanded: 1,
        });
      }
    }
    return entries;
  }

  _findContainingChapter(node, chapters) {
    // 找位置: 节点位于 chapter 节点正下方 (最靠近)
    let best = null;
    let bestDist = Infinity;
    for (const ch of chapters) {
      if (node.y >= ch.y + ch.height) {
        const dist = node.y - (ch.y + ch.height);
        if (dist < bestDist) {
          bestDist = dist;
          best = { id: chapters.indexOf(ch) >= 0 ? `ch-${ch.id}` : null };
          // 改为使用对应的大纲条目 id
        }
      }
    }
    return best;
  }

  // ---------- 公共 API ----------

  /** 获取树形结构 */
  getTree() {
    const byParent = new Map();
    for (const e of this.entries) {
      const k = e.parentId || '__root__';
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k).push(e);
    }
    for (const arr of byParent.values()) {
      arr.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    }
    const build = (parentId) => {
      const list = byParent.get(parentId || '__root__') || [];
      return list.map(e => ({
        ...e,
        node: e.nodeId ? this.nodes.find(n => n.id === e.nodeId) : null,
        children: build(e.id),
      }));
    };
    return build(null);
  }

  setSelected(nodeId) {
    this.selectedNodeId = nodeId;
    this._emit();
  }

  toggleExpand(id) {
    const entry = this.entries.find(e => e.id === id);
    if (!entry) return;
    entry.isExpanded = entry.isExpanded ? 0 : 1;
    this.repo.saveOutlineEntry(entry).catch(() => {});
    this._emit();
  }

  async addChapter(title, worldY = 0) {
    const node = {
      id: crypto.randomUUID(),
      type: NodeTypes.CHAPTER,
      x: 0,
      y: worldY,
      width: 280,
      height: 80,
      title: title || '新章节',
      content: '',
      parentId: null,
      style: { fillColor: '#dbeafe' },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.nodes.push(node);
    const entry = {
      id: crypto.randomUUID(),
      nodeId: node.id,
      parentId: null,
      sortOrder: this.entries.filter(e => !e.parentId).length,
      isExpanded: 1,
    };
    this.entries.push(entry);
    await this.repo.saveNode(node);
    await this.repo.saveOutlineEntry(entry);
    this._emit();
    return node;
  }

  async removeNode(nodeId) {
    this.nodes = this.nodes.filter(n => n.id !== nodeId);
    this.entries = this.entries.filter(e => e.nodeId !== nodeId);
    await this.repo.deleteNode(nodeId);
    await this.repo.deleteOutlineEntryByNode?.(nodeId);
    this._emit();
  }

  /** 按文字筛选 */
  filter(query) {
    if (!query) return this.getTree();
    const q = query.toLowerCase();
    const match = (e) => {
      const n = e.nodeId ? this.nodes.find(n => n.id === e.nodeId) : null;
      if (!n) return e.label?.toLowerCase().includes(q);
      return (n.title || '').toLowerCase().includes(q) ||
             (n.content || '').toLowerCase().includes(q);
    };
    const tree = this.getTree();
    const filter = (list) => {
      const out = [];
      for (const e of list) {
        const children = filter(e.children || []);
        if (match(e) || children.length > 0) {
          out.push({ ...e, children });
        }
      }
      return out;
    };
    return filter(tree);
  }
}
