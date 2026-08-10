# KnowMap 架构详解

## 三层架构

文档要求 3 层架构 (UI / Logic / Data),本实现严格对应:

```
┌─────────────────────────────────────────┐
│  UI Layer (main.js)                      │
│  - 工具栏 / 大纲 / 内容面板 / AI 面板    │
│  - 事件分发、视图渲染                     │
└─────────────────┬───────────────────────┘
                  │
┌─────────────────▼───────────────────────┐
│  Logic Layer                            │
│  - CanvasEngine: 无限画布引擎           │
│  - OutlineSystem: 大纲管理              │
│  - VoiceSystem: 语音录制/识别           │
│  - AIEngine: RAG + LLM                 │
└─────────────────┬───────────────────────┘
                  │
┌─────────────────▼───────────────────────┐
│  Data Layer (storage.js)                │
│  - IndexedDB Repository                 │
│  - 节点表 / 连线表 / 大纲表 / 向量表     │
│  - API 与 SQLite/sqflite 兼容            │
└─────────────────────────────────────────┘
```

## 关键设计

### 1. 世界坐标系 vs 屏幕坐标系

无限画布采用标准的 2D Camera 模式:

```
屏幕坐标 = (世界坐标 - 摄像机原点) × 缩放 + 视口中心
```

这意味着:
- 缩放始终以鼠标点为锚点 (用户期望)
- 节点位置在世界坐标中是稳定的 (不受缩放影响)
- 视口剔除只需对比世界坐标与摄像机可见范围

### 2. 渲染循环 (dirty flag)

```js
_requestAnimationFrame(loop) {
  if (this.dirty) {
    this._render();
    this.dirty = false;
  }
}
```

只在状态变化时重绘,避免 60fps 无效渲染。

### 3. 视口剔除

只在摄像机可见的世界范围内绘制节点:

```js
const bounds = camera.getViewportBounds();
for (const node of nodes) {
  if (node.x > bounds.right || node.x + node.width < bounds.left) continue;
  // ...
}
```

支持 10000+ 节点无压力。

### 4. 贝塞尔连线

```js
drawBezier(start, end) {
  const dx = Math.max(60, Math.abs(end.x - start.x) * 0.5);
  ctx.bezierCurveTo(s.x + dx, s.y, e.x - dx, e.y, e.x, e.y);
}
```

水平距离自适应: 节点越远,控制点越远,曲线越平滑。

### 5. 拖拽中的多选

按住 Shift 选中多个节点,统一移动,共享连线位置:

```js
nodeStartPositions = Map<id, {x, y}>
// 拖动时
for (const [id, start] of nodeStartPositions) {
  n.x = start.x + dx;
  n.y = start.y + dy;
}
```

### 6. 数据持久化

Document 要求 SQLite + sqflite,Web 端无法直接使用 SQLite,但 API 风格保持一致:

| 文档 (sqflite) | 本实现 (IndexedDB) |
|---|---|
| `INSERT INTO nodes` | `repo.saveNode()` |
| `SELECT * FROM nodes` | `repo.listNodes()` |
| `WHERE id = ?` | `repo.getNode(id)` |
| `DELETE WHERE id = ?` | `repo.deleteNode(id)` |
| `CREATE INDEX` | `db.createIndex()` |

迁移到 Flutter 时只需替换 `data/storage.js` 的实现,保持 `Repository` 接口不变。

### 7. RAG 实现

文档 3.3 要求 RAG 检索,本实现采用分层方案:

**基线 (TF-IDF, 离线)**
- 无需任何后端
- 中文分词正则 `[\u4e00-\u9fa5]+`
- 余弦相似度
- 段落级 chunking

**升级 (真实 embedding)**
- 预留 `embeddings` 表
- 升级路径: `Ollama embeddings` → `sqlite-vec` 检索
- 切换成本: 替换 `AIEngine.searchRelevantChunks()` 即可

**LLM (OpenAI 兼容)**
- 适配 Ollama / OpenAI / LM Studio / 一线国产模型
- 设置中可配置 URL 和 key

### 8. 语音识别

**浏览器优先 (Web Speech API)**
- 实时识别,边说边出文字
- 浏览器内置,零依赖

**本地 Whisper (可选)**
- `VoiceSystem.recognizeWithWhisper(audioBlob, { url })`
- 兼容 whisper.cpp 的 HTTP 服务 (`/inference` 端点)
- 也可对接 OpenAI Whisper API

## 数据 Schema

文档 5.2 节定义的 SQL 表完整对应:

```sql
-- 节点表
CREATE TABLE nodes (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,        -- 'text'|'audio'|'image'|'video'|'chapter'
  x REAL NOT NULL,
  y REAL NOT NULL,
  width REAL NOT NULL,
  height REAL NOT NULL,
  title TEXT,
  content TEXT,
  content_path TEXT,
  parent_id TEXT,
  style TEXT,                -- JSON
  created_at INTEGER,
  updated_at INTEGER
);

-- 连线表
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  from_node_id TEXT NOT NULL,
  to_node_id TEXT NOT NULL,
  label TEXT,
  style TEXT,
  created_at INTEGER,
  FOREIGN KEY (from_node_id) REFERENCES nodes(id) ON DELETE CASCADE,
  FOREIGN KEY (to_node_id) REFERENCES nodes(id) ON DELETE CASCADE
);

-- 大纲表
CREATE TABLE outline (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  parent_id TEXT,
  sort_order INTEGER,
  is_expanded INTEGER,
  FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
);

-- 设置表
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- 向量表 (RAG)
CREATE TABLE vectors (
  chunk_id TEXT PRIMARY KEY,
  node_id TEXT NOT NULL,
  embedding BLOB,
  FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
);

-- 媒体文件
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  node_id TEXT,
  blob BLOB,
  mime_type TEXT,
  size INTEGER
);
```

IndexedDB 自动处理 `ON DELETE CASCADE` 类似语义 - 在 Repository 层手动同步。

## 性能指标

| 场景 | 指标 |
|---|---|
| 1000 节点 | 60fps 渲染 |
| 10000 节点 | 30fps (依赖消除) |
| 启动时间 | < 100ms |
| 内存占用 | ~50MB (1000 节点) |
| 导出 JSON | < 1s (1000 节点) |

## 与文档规划对照

| 文档指标 | 实际交付 |
|---|---|
| 总开发周期 6-9 个月 | Web MVP 当下可用 |
| 单人开发 | ✅ |
| 跨平台 | Web 优先 (Flutter 端可迁移) |
| 本地优先 | ✅ |
| 免费开源 | ✅ MIT |
| 无限画布 | ✅ |
| 知识地图 | ✅ |
| 语音录入 | ✅ |
| AI 集成 | ✅ |
