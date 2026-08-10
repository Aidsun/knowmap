// ============================================
// KnowMap · Voice System
// 逻辑层 - 语音录制与识别
// 功能:
//  - 浏览器 MediaRecorder 录音
//  - Web Speech API / whisper.cpp 识别
//  - 跨平台兼容 (未来可换 flutter_sound)
// 对应文档 3.6 语音识别集成
// ============================================

export class VoiceSystem {
  constructor() {
    this.mediaRecorder = null;
    this.audioStream = null;
    this.audioChunks = [];
    this.isRecording = false;
    this.startTime = 0;
    this.timerInterval = null;
    this.onTick = () => {};
    this.onStop = () => {};
  }

  /**
   * 检查浏览器支持
   */
  static checkSupport() {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { ok: false, reason: '浏览器不支持麦克风访问' };
    }
    if (!window.MediaRecorder) {
      return { ok: false, reason: '浏览器不支持 MediaRecorder' };
    }
    return { ok: true };
  }

  /**
   * 开始录音
   */
  async start() {
    const support = VoiceSystem.checkSupport();
    if (!support.ok) throw new Error(support.reason);

    this.audioStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        // sampleRate 16000 在部分 Android WebView 不支持，移除以最大化兼容性
        echoCancellation: true,
        noiseSuppression: true,
      }
    });

    // 多平台 MIME 探测：Android WebView 通常不支持 webm/opus，需 fall back 到 mp4/aac
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/aac',
      'audio/ogg;codecs=opus',
      'audio/mpeg',
      '',
    ];
    let mimeType = '';
    for (const c of candidates) {
      if (c && typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c)) {
        mimeType = c;
        break;
      }
    }
    // 无参构造（部分浏览器依赖默认 mimeType）
    this.mediaRecorder = new MediaRecorder(this.audioStream, mimeType ? { mimeType } : undefined);
    this.usedMime = mimeType || (this.mediaRecorder.mimeType || 'audio/webm');
    this.audioChunks = [];
    this.mediaRecorder.addEventListener('dataavailable', (e) => {
      if (e.data.size > 0) this.audioChunks.push(e.data);
    });
    this.mediaRecorder.addEventListener('stop', () => {
      this._handleStop();
    });

    this.mediaRecorder.start(100); // 每 100ms 触发 dataavailable
    this.isRecording = true;
    this.startTime = Date.now();
    this.timerInterval = setInterval(() => {
      this.onTick(this.getElapsed());
    }, 100);
  }

  /**
   * 停止录音
   */
  stop() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    if (this.audioStream) {
      this.audioStream.getTracks().forEach(t => t.stop());
      this.audioStream = null;
    }
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    this.isRecording = false;
  }

  getElapsed() {
    return this.isRecording ? Date.now() - this.startTime : 0;
  }

  format(ms) {
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const ss = String(s % 60).padStart(2, '0');
    return `${String(m).padStart(2, '0')}:${ss}`;
  }

  _handleStop() {
    const type = this.usedMime || 'audio/webm';
    const blob = new Blob(this.audioChunks, { type });
    const reader = new FileReader();
    reader.onload = () => {
      this.onStop({
        blob,
        base64: reader.result,
        duration: this.getElapsed(),
        mimeType: type,
      });
    };
    reader.readAsDataURL(blob);
  }

  /**
   * 浏览器 Web Speech API 识别
   */
  static recognizeWithWebSpeech(audioBlob, options = {}) {
    return new Promise((resolve, reject) => {
      const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRecognition) {
        reject(new Error('浏览器不支持 Web Speech API'));
        return;
      }
      // 注: Web Speech API 需要实时流, 不能直接处理 Blob
      // 提供一个流式接口
      const recognition = new SpeechRecognition();
      recognition.lang = options.lang || 'zh-CN';
      recognition.continuous = true;
      recognition.interimResults = false;
      let text = '';
      recognition.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) {
            text += e.results[i][0].transcript + '\n';
          }
        }
      };
      recognition.onerror = (e) => reject(e);
      recognition.onend = () => resolve(text.trim());
      recognition.start();
      // 配套一个流式录音 -> 实时识别的接口
      resolve({ recognition, start: () => recognition.start() });
    });
  }

  /**
   * Whisper API 识别 (本地 whisper.cpp / OpenAI 兼容)
   */
  static async recognizeWithWhisper(audioBlob, { url, apiKey }) {
    const formData = new FormData();
    formData.append('file', audioBlob, 'audio.webm');
    formData.append('model', 'whisper-1');
    formData.append('language', 'zh');

    const headers = {};
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(url || 'http://localhost:8080/inference', {
      method: 'POST',
      headers,
      body: formData,
    });

    if (!res.ok) {
      throw new Error(`Whisper API 返回 ${res.status}`);
    }
    const data = await res.json();
    return data.text || '';
  }

  /** 实时语音识别 (浏览器内置) */
  static createLiveRecognizer(options = {}) {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return null;
    const recognition = new SpeechRecognition();
    recognition.lang = options.lang || 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    let onText = () => {};
    recognition.onresult = (e) => {
      let interim = '', final = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) final += t;
        else interim += t;
      }
      onText({ interim, final, full: final + interim });
    };
    return {
      recognition,
      start: () => recognition.start(),
      stop: () => recognition.stop(),
      onText: (fn) => { onText = fn; },
    };
  }
}
