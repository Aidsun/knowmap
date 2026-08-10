// ============================================
// KnowMap · AI Engine
// 逻辑层 - AI 问答与 RAG 检索
// 功能:
//  - 简单向量检索 (TF-IDF 兜底, 无需重型 embedding)
//  - 可选真实 embedding (本地 Ollama / OpenAI compatible)
//  - 上下文拼接 + LLM 调用
//  - 高亮相关节点 + 画布跳转
// 对应文档 3.3 AI 集成
// ============================================

export class AIEngine {
  constructor(repository) {
    this.repo = repository;
    this.config = {
      url: 'http://localhost:11434/v1',
      model: 'qwen2.5:7b',
      apiKey: '',
      topK: 5,
      maxContextTokens: 3000,
    };
  }

  setConfig(cfg) {
    this.config = { ...this.config, ...cfg };
  }

  /**
   * 简单向量检索 - 基于 TF-IDF 的轻量级实现
   * 适用于: 无 embedding 服务的离线环境
   * 抽取连贯段落 → 计算查询与每个 chunk 的余弦相似度
   */
  async searchRelevantChunks(query, { topK = 5 } = {}) {
    const nodes = await this.repo.listNodes();
    const chunks = [];
    for (const node of nodes) {
      // 拆分节点内容为段落
      const text = [node.title, node.content].filter(Boolean).join('\n');
      if (!text.trim()) continue;
      const paragraphs = text.split(/\n{2,}|\r\n{2,}/).filter(p => p.trim().length > 8);
      for (let i = 0; i < paragraphs.length; i++) {
        const chunk = paragraphs[i].trim();
        if (chunk.length < 8) continue;
        chunks.push({
          chunkId: `${node.id}#${i}`,
          nodeId: node.id,
          content: chunk,
          node,
        });
      }
    }

    if (chunks.length === 0) return [];

    // 分词
    const tokenize = (text) => {
      const out = new Map();
      const tokens = text.toLowerCase().match(/[\u4e00-\u9fa5]+|[a-z0-9]+/g) || [];
      for (const t of tokens) {
        out.set(t, (out.get(t) || 0) + 1);
      }
      return out;
    };

    // IDF 计算
    const N = chunks.length;
    const idf = new Map();
    const docFreq = new Map();
    for (const c of chunks) {
      const tokens = tokenize(c.content);
      const seen = new Set();
      for (const t of tokens.keys()) {
        if (!seen.has(t)) {
          docFreq.set(t, (docFreq.get(t) || 0) + 1);
          seen.add(t);
        }
      }
    }
    for (const [t, df] of docFreq) {
      idf.set(t, Math.log(1 + N / df));
    }

    // 向量化
    const vectorize = (text) => {
      const tokens = tokenize(text);
      const tf = new Map();
      let len = 0;
      for (const v of tokens.values()) len += v;
      for (const [t, c] of tokens) {
        tf.set(t, (c / Math.max(1, len)) * (idf.get(t) || 1));
      }
      return tf;
    };

    const qVec = vectorize(query);
    const sqrtQ = Math.sqrt(sum([...qVec.values()].map(x => x * x)));

    const scored = chunks.map(c => {
      const cVec = vectorize(c.content);
      let dot = 0;
      for (const [t, qv] of qVec) {
        if (cVec.has(t)) dot += qv * cVec.get(t);
      }
      const sqrtC = Math.sqrt(sum([...cVec.values()].map(x => x * x)));
      const score = (sqrtQ && sqrtC) ? dot / (sqrtQ * sqrtC) : 0;
      return { ...c, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  /**
   * 调用 LLM
   */
  async chat(messages, options = {}) {
    const { url, model, apiKey } = this.config;
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature ?? 0.7,
        max_tokens: options.maxTokens ?? 800,
        stream: false,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`LLM API ${res.status}: ${text.slice(0, 200)}`);
    }
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  }

  /** 流式调用 LLM */
  async *chatStream(messages, options = {}) {
    const { url, model, apiKey } = this.config;
    const res = await fetch(`${url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: options.temperature ?? 0.7,
        max_tokens: options.maxTokens ?? 800,
        stream: true,
      }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`LLM API ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const m = line.match(/^data: (.+)$/);
        if (!m) continue;
        if (m[1] === '[DONE]') return;
        try {
          const data = JSON.parse(m[1]);
          const delta = data.choices?.[0]?.delta?.content || '';
          if (delta) yield delta;
        } catch (e) { /* ignore */ }
      }
    }
  }

  /**
   * RAG 问答 - 完整流程
   * 用户问题 → 检索相关片段 → 拼上下文 → LLM → 返回答案 + 引用节点
   */
  async ask(question, options = {}) {
    const topK = options.topK ?? this.config.topK;
    const chunks = await this.searchRelevantChunks(question, { topK });

    if (chunks.length === 0 || chunks[0].score < 0.01) {
      // 没有任何匹配
      const msg = await this.chat([
        { role: 'system', content: '你是 KnowMap 知识助手。当前笔记库中未找到相关内容, 请直接告知用户并给出建议。' },
        { role: 'user', content: question },
      ], { maxTokens: 400 });
      return { answer: msg, references: [] };
    }

    const context = chunks.map((c, i) =>
      `[${i + 1}] ${c.content}\n  (来源: ${c.node.title || '未命名'})`
    ).join('\n\n');

    const systemPrompt = `你是 KnowMap 知识助手。用户在整理个人知识库, 现在基于用户笔记中的相关片段回答问题。
规则:
- 优先使用提供的片段回答
- 引用时用 [1]、[2] 等标记
- 如果片段不足以回答, 明确告知
- 回答简洁、可操作
- 输出末尾列出: "相关节点: N1, N2, ..." 让我能跳转`;

    const msg = await this.chat([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `问题: ${question}\n\n笔记片段:\n${context}` },
    ], { maxTokens: 800 });

    return {
      answer: msg,
      references: chunks.map((c, i) => ({
        index: i + 1,
        nodeId: c.nodeId,
        chunkId: c.chunkId,
        score: c.score,
        snippet: c.content.slice(0, 100),
        node: c.node,
      })),
    };
  }

  /**
   * 智能定位 - 把"找关于xxx的笔记"转换为坐标跳转
   */
  async smartLocate(query) {
    const chunks = await this.searchRelevantChunks(query, { topK: 8 });
    const nodeIds = new Set(chunks.map(c => c.nodeId));
    const refs = chunks.map(c => ({
      nodeId: c.nodeId,
      score: c.score,
      title: c.node.title || '未命名',
    })).filter((v, i, a) => a.findIndex(x => x.nodeId === v.nodeId) === i);
    return { refs, nodeIds: [...nodeIds] };
  }
}

function sum(arr) {
  let s = 0;
  for (const v of arr) s += v;
  return s;
}
