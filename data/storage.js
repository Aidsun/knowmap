// ============================================
// KnowMap · Storage
// 数据层 - IndexedDB 持久化
// 提供与 SQLite + sqflite API 类似的异步接口
// 便于日后直接迁移到 Flutter sqflite
// ============================================

import { STORES, createNodeDefaults, validateNode } from './schema.js';

/**
 * 底层数据库封装 - IndexedDB
 * 命名空间 LocalDB,与 SQLite 保持 API 风格一致
 */
class LocalDB {
  constructor(name = 'knowmap', version = 1) {
    this.name = name;
    this.version = version;
    this._db = null;
  }

  async open() {
    if (this._db) return this._db;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.name, this.version);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        this._onUpgrade(db, e.oldVersion);
      };
      req.onsuccess = (e) => {
        this._db = e.target.result;
        this._db.onerror = (err) => {
          console.error('[DB error]', err);
        };
        resolve(this._db);
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  _onUpgrade(db, oldVersion) {
    // 节点表
    if (!db.objectStoreNames.contains(STORES.NODES)) {
      const nodes = db.createObjectStore(STORES.NODES, { keyPath: 'id' });
      nodes.createIndex('parentId', 'parentId', { unique: false });
      nodes.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
    // 连线表
    if (!db.objectStoreNames.contains(STORES.CONNECTIONS)) {
      const conns = db.createObjectStore(STORES.CONNECTIONS, { keyPath: 'id' });
      conns.createIndex('fromNodeId', 'fromNodeId', { unique: false });
      conns.createIndex('toNodeId', 'toNodeId', { unique: false });
    }
    // 大纲表 (与节点关联,但独立维护层级)
    if (!db.objectStoreNames.contains(STORES.OUTLINE)) {
      db.createObjectStore(STORES.OUTLINE, { keyPath: 'id' });
    }
    // 媒体文件
    if (!db.objectStoreNames.contains(STORES.FILES)) {
      db.createObjectStore(STORES.FILES, { keyPath: 'id' });
    }
    // 向量表
    if (!db.objectStoreNames.contains(STORES.VECTORS)) {
      const v = db.createObjectStore(STORES.VECTORS, { keyPath: 'chunkId' });
      v.createIndex('nodeId', 'nodeId', { unique: false });
    }
    // 设置
    if (!db.objectStoreNames.contains(STORES.SETTINGS)) {
      db.createObjectStore(STORES.SETTINGS, { keyPath: 'key' });
    }
  }

  async _tx(store, mode = 'readonly') {
    const db = await this.open();
    return db.transaction(store, mode).objectStore(store);
  }

  async _wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async get(store, key) {
    const s = await this._tx(store);
    return this._wrap(s.get(key));
  }

  async getAll(store) {
    const s = await this._tx(store);
    return this._wrap(s.getAll());
  }

  async put(store, value) {
    const s = await this._tx(store, 'readwrite');
    return this._wrap(s.put(value));
  }

  async delete(store, key) {
    const s = await this._tx(store, 'readwrite');
    return this._wrap(s.delete(key));
  }

  async bulkPut(store, items) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      const s = tx.objectStore(store);
      for (const item of items) s.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async clear(store) {
    const s = await this._tx(store, 'readwrite');
    return this._wrap(s.clear());
  }

  async getByIndex(store, indexName, value) {
    const s = await this._tx(store);
    const idx = s.index(indexName);
    return this._wrap(idx.getAll(value));
  }
}

/**
 * 仓库层 - 提供面向业务的高级 CRUD
 * 对应文档 5.2 节点表 / 连线表 / 大纲表
 */
export class Repository {
  constructor() {
    this.db = new LocalDB('knowmap', 1);
  }

  async init() {
    await this.db.open();
    return this;
  }

  // ---------- 节点 ----------
  async listNodes() {
    return this.db.getAll(STORES.NODES);
  }

  async getNode(id) {
    return this.db.get(STORES.NODES, id);
  }

  async saveNode(node) {
    validateNode(node);
    node.updatedAt = Date.now();
    await this.db.put(STORES.NODES, node);
    return node;
  }

  async saveNodes(nodes) {
    const now = Date.now();
    for (const n of nodes) {
      n.updatedAt = now;
      validateNode(n);
    }
    await this.db.bulkPut(STORES.NODES, nodes);
    return nodes;
  }

  async deleteNode(id) {
    // 同时删除关联的连线
    const conns = await this.db.getAll(STORES.CONNECTIONS);
    const orphaned = conns.filter(c => c.fromNodeId === id || c.toNodeId === id);
    await this.db.bulkPut(STORES.CONNECTIONS, orphaned); // no-op
    for (const c of orphaned) {
      await this.db.delete(STORES.CONNECTIONS, c.id);
    }
    // 同时删除向量
    const vectors = await this.db.getByIndex(STORES.VECTORS, 'nodeId', id);
    for (const v of vectors) {
      await this.db.delete(STORES.VECTORS, v.chunkId);
    }
    await this.db.delete(STORES.NODES, id);
  }

  // ---------- 连线 ----------
  async listConnections() {
    return this.db.getAll(STORES.CONNECTIONS);
  }

  async saveConnection(conn) {
    if (!conn.id) conn.id = crypto.randomUUID();
    conn.createdAt = conn.createdAt || Date.now();
    await this.db.put(STORES.CONNECTIONS, conn);
    return conn;
  }

  async deleteConnection(id) {
    await this.db.delete(STORES.CONNECTIONS, id);
  }

  // ---------- 大纲 ----------
  async listOutline() {
    return this.db.getAll(STORES.OUTLINE);
  }

  async saveOutlineEntry(entry) {
    if (!entry.id) entry.id = crypto.randomUUID();
    await this.db.put(STORES.OUTLINE, entry);
    return entry;
  }

  async saveOutlineEntries(entries) {
    await this.db.bulkPut(STORES.OUTLINE, entries);
    return entries;
  }

  async deleteOutlineEntry(id) {
    await this.db.delete(STORES.OUTLINE, id);
  }

  // ---------- 向量 ----------
  async saveVector(chunk) {
    await this.db.put(STORES.VECTORS, chunk);
  }

  async listVectors() {
    return this.db.getAll(STORES.VECTORS);
  }

  async deleteVectorsByNode(nodeId) {
    const all = await this.db.getByIndex(STORES.VECTORS, 'nodeId', nodeId);
    for (const v of all) {
      await this.db.delete(STORES.VECTORS, v.chunkId);
    }
  }

  // ---------- 媒体文件 ----------
  async saveFile(file) {
    if (!file.id) file.id = crypto.randomUUID();
    await this.db.put(STORES.FILES, file);
    return file;
  }

  async getFile(id) {
    return this.db.get(STORES.FILES, id);
  }

  // ---------- 设置 ----------
  async getSetting(key, fallback = null) {
    const r = await this.db.get(STORES.SETTINGS, key);
    return r ? r.value : fallback;
  }

  async setSetting(key, value) {
    await this.db.put(STORES.SETTINGS, { key, value });
  }

  async getAllSettings() {
    const list = await this.db.getAll(STORES.SETTINGS);
    const out = {};
    for (const item of list) out[item.key] = item.value;
    return out;
  }

  // ---------- 导入/导出 ----------
  async exportAll() {
    const [nodes, connections, outline, vectors, settings] = await Promise.all([
      this.db.getAll(STORES.NODES),
      this.db.getAll(STORES.CONNECTIONS),
      this.db.getAll(STORES.OUTLINE),
      this.db.getAll(STORES.VECTORS),
      this.db.getAll(STORES.SETTINGS),
    ]);
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      nodes,
      connections,
      outline,
      vectors,
      settings,
    };
  }

  async importAll(data, mode = 'merge') {
    if (!data || !Array.isArray(data.nodes)) {
      throw new Error('Invalid import data');
    }
    if (mode === 'replace') {
      for (const store of [STORES.NODES, STORES.CONNECTIONS, STORES.OUTLINE, STORES.VECTORS, STORES.SETTINGS]) {
        await this.db.clear(store);
      }
    }
    if (data.nodes?.length) await this.db.bulkPut(STORES.NODES, data.nodes);
    if (data.connections?.length) await this.db.bulkPut(STORES.CONNECTIONS, data.connections);
    if (data.outline?.length) await this.db.bulkPut(STORES.OUTLINE, data.outline);
    if (data.vectors?.length) await this.db.bulkPut(STORES.VECTORS, data.vectors);
    if (data.settings?.length) await this.db.bulkPut(STORES.SETTINGS, data.settings);
  }

  // ---------- 清空 ----------
  async clearAll() {
    for (const store of [STORES.NODES, STORES.CONNECTIONS, STORES.OUTLINE, STORES.VECTORS, STORES.SETTINGS]) {
      await this.db.clear(store);
    }
  }
}
