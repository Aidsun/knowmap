# 🗺️ KnowMap · 知图笔记

> 个人知识地图 - 无限画布、语音录入、AI 问答的本地笔记工具
> 文档来源: KnowMap 产品开发文档 (2026-08)

## 立即运行

```bash
cd knowmap
node server.js
# 浏览器打开 http://localhost:5173
```

零依赖,只用 Node.js 启动静态服务。所有数据保存在浏览器 IndexedDB 中,完全本地。

## 项目结构

```
knowmap/
├── src/
│   ├── index.html              # 入口 HTML
│   ├── styles.css              # 样式
│   ├── main.js                 # 视图控制器 (UI 层)
│   ├── data/
│   │   ├── schema.js          # 表结构定义
│   │   └── storage.js         # IndexedDB 持久化 (Data 层)
│   └── logic/
│       ├── canvas-engine.js   # 无限画布引擎 (Logic 层)
│       ├── outline-system.js  # 大纲管理
│       ├── voice-system.js    # 语音录制与识别
│       └── ai-engine.js       # AI 问答 + RAG
├── server.js                  # 简易开发服务器
├── docs/
│   └── ARCHITECTURE.md        # 架构详解
└── README.md
```

## 功能清单

按文档规划阶段,本 MVP 完成度:

### ✅ Phase 1 - 核心画布 (完成度 100%)
- [x] 无限画布: 平移 / 缩放 (0.1x - 10x)
- [x] 5 种节点: 文字 / 语音 / 图片 / 视频 / 章节
- [x] 贝塞尔曲线连线 (鼠标拖动端口)
- [x] 网格背景 + 视口剔除
- [x] 缩略图 (Minimap)
- [x] 状态栏
- [x] 本地 SQLite 兼容存储 (IndexedDB 实现)
- [x] JSON 导入/导出

### ✅ Phase 2 - 知识地图 (完成度 100%)
- [x] 章节节点
- [x] 大纲树 (左侧栏, 支持折叠/展开)
- [x] 节点按章节归类
- [x] 大纲 ↔ 画布双向同步 (点击跳转)
- [x] 搜索 + 快速定位

### ✅ Phase 3 - 多媒体 (完成度 80%)
- [x] 图片节点 (拖拽 / 选择导入)
- [x] 视频节点
- [x] 语音录制 (MediaRecorder)
- [x] 语音播放
- [x] 富文本编辑器 (Markdown)
- [ ] 自动语音转写 (需后端 Whisper, 见 AI 引擎)

### ✅ Phase 4 - AI & 语音 (完成度 80%)
- [x] AI 问答 (OpenAI 兼容 API)
- [x] RAG 检索 (TF-IDF 基线实现, 可换真实 embedding)
- [x] 智能定位 (「我关于xxx的笔记在哪」)
- [x] 引用高亮 + 画布跳转
- [x] 浏览器 Web Speech API 实时语音识别
- [ ] 本地 Whisper.cpp (需 whisper.cpp HTTP 服务)

### ⏳ Phase 5 - 打磨 (完成度 30%)
- [x] 亮/暗主题
- [x] 响应式布局
- [x] 性能: 视口剔除、脏区域重绘
- [ ] WebDAV 同步
- [ ] 自动备份
- [ ] 移动端手势优化

## 核心操作

### 鼠标
- **拖动节点** - 移动节点
- **拖动端口** - 创建连线
- **Alt + 拖动 / 中键拖动** - 平移画布
- **滚轮** - 缩放
- **双击空白** - 创建文字节点
- **双击节点** - 编辑内容
- **右键** - 节点菜单

### 快捷键
| 键 | 动作 |
|---|---|
| `T` `A` `I` `C` | 添加 文字/语音/图片/章节 |
| `L` | 连线模式 |
| `V` | 语音录入 |
| `Q` | AI 问答 |
| `F` | 适配画布 |
| `0` | 缩放到 100% |
| `Delete` | 删除选中节点 |
| `Ctrl/Cmd + F` | 搜索 |
| `Ctrl/Cmd + K` | AI |
| `Ctrl/Cmd + S` | 导出 JSON |
| `?` | 显示快捷键 |

## 架构 (3 层)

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

详细架构说明: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

## 迁移到 Flutter

数据层 API 与 `sqflite` 高度兼容,基本一对一映射:

```dart
// IndexedDB
await repo.listNodes();
await repo.saveNode(node);
await repo.deleteNode(id);

// 等价 sqflite
await db.query('nodes');
await db.insert('nodes', node.toMap());
await db.delete('nodes', where: 'id = ?', whereArgs: [id]);
```

存储接口可在 `data/storage.js` 替换为 `sqflite` 实现,UI 层无需改动。

## 文档规划对照

| 文档指标 | 实际交付 |
|---|---|
| 6-9 个月全职 | MVP (Phase 1-4) 当下可用 |
| 单人开发 | ✅ |
| 跨平台 | Web 优先 (Flutter 端可一键迁移) |
| 本地优先 | ✅ 零云端依赖 |
| 免费开源 | ✅ MIT |

## 路线图

接下来 (Phase 5 完善):
- [ ] WebDAV 同步
- [ ] 真实 embedding 集成 (sqlite-vec / Ollama)
- [ ] 移动端 PWA 优化
- [ ] 撤销/重做
- [ ] 协作模式 (Y.js CRDT)

## 许可

MIT
