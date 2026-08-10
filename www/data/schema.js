// ============================================
// KnowMap · Schema
// 数据层 - 表结构定义 (本地 SQLite 兼容 / IndexedDB 实现)
// 对应文档 5.2 数据库 Schema
// ============================================

export const NodeTypes = Object.freeze({
  TEXT: 'text',
  AUDIO: 'audio',
  IMAGE: 'image',
  VIDEO: 'video',
  CHAPTER: 'chapter',
});

export const NodeShapes = Object.freeze({
  RECT: 'rect',       // 矩形（直角）
  ROUNDED: 'rounded', // 圆角矩形
  CIRCLE: 'circle',   // 圆形/胶囊
  DIAMOND: 'diamond', // 菱形
});

export const STORES = Object.freeze({
  NODES: 'nodes',
  CONNECTIONS: 'connections',
  OUTLINE: 'outline',
  EMBEDDINGS: 'embeddings',
  SETTINGS: 'settings',
  FILES: 'files',
  VECTORS: 'vectors',
});

// 节点最大尺寸限制
export const Limits = Object.freeze({
  MIN_WIDTH: 100,
  MIN_HEIGHT: 50,
  MAX_WIDTH: 1600,
  MAX_HEIGHT: 1200,
  DEFAULT_WIDTH: 240,
  DEFAULT_HEIGHT: 140,
  TITLE_MAX: 80,
  CONTENT_MAX: 50000,
  ZOOM_MIN: 0.1,
  ZOOM_MAX: 10,
});

// 节点默认样式
export const DefaultStyle = Object.freeze({
  borderColor: '#c8c4b8',
  borderWidth: 1,
  borderRadius: 6,
  fillColor: '#ffffff',
  textColor: '#2a2a2a',
  fontSize: 13,
  fontFamily: 'system-ui',
  shape: NodeShapes.ROUNDED, // 节点形状
  strokeColor: '#3b82f6',     // 笔迹颜色（freehand）
  strokeWidth: 2,            // 笔迹粗细
});

// 校验节点 ID
export function isValidId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 64;
}

// 校验节点对象
export function validateNode(node) {
  if (!node || typeof node !== 'object') {
    throw new Error('Node must be an object');
  }
  if (!isValidId(node.id)) {
    throw new Error('Invalid node id');
  }
  if (!Object.values(NodeTypes).includes(node.type)) {
    throw new Error('Invalid node type');
  }
  if (typeof node.x !== 'number' || isNaN(node.x)) {
    throw new Error('Invalid x coordinate');
  }
  if (typeof node.y !== 'number' || isNaN(node.y)) {
    throw new Error('Invalid y coordinate');
  }
  return true;
}

// 节点默认值
export function createNodeDefaults(partial = {}) {
  const now = Date.now();
  return {
    id: partial.id || crypto.randomUUID(),
    type: partial.type || NodeTypes.TEXT,
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    width: partial.width ?? Limits.DEFAULT_WIDTH,
    height: partial.height ?? Limits.DEFAULT_HEIGHT,
    title: partial.title ?? '',
    content: partial.content ?? '',
    contentPath: partial.contentPath ?? null,
    parentId: partial.parentId ?? null,
    // 双向链接：存储所链接的其他节点 ID 列表
    links: partial.links ?? [],
    // 手绘笔迹：[{points:[{x,y}],color,lineWidth}]
    strokes: partial.strokes ?? [],
    style: partial.style ?? { ...DefaultStyle },
    createdAt: partial.createdAt ?? now,
    updatedAt: partial.updatedAt ?? now,
  };
}
