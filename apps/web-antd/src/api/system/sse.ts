/**
 * 站内信 SSE 客户端。
 *
 * <p>浏览器原生 EventSource 无法设置请求头，而断线补推依赖 {@code Last-Event-ID} 头；
 * 这里用 fetch 流式读取，重连时显式回传服务端给出的最后一个事件 ID，接入 starter 4.6.0
 * 的 SSE 断线补推能力。</p>
 */

export interface SseFrame {
  data: string;
  event?: string;
  id?: string;
}

export interface SseParser {
  feed: (chunk: string) => void;
  reset: () => void;
}

/**
 * 按 SSE 规范解析事件流：支持 CRLF/LF/CR、多行 data、注释心跳，冒号后至多剥离一个空格。
 *
 * @param onFrame 完整帧回调（只在有 data 行时派发）
 * @returns 可增量 feed 的解析器
 */
export function createSseParser(onFrame: (frame: SseFrame) => void): SseParser {
  let buffer = '';
  let dataLines: string[] = [];
  let eventName = '';
  let lastEventId: string | undefined;

  function dispatchFrame() {
    if (dataLines.length > 0) {
      const frame: SseFrame = { data: dataLines.join('\n') };
      if (eventName) {
        frame.event = eventName;
      }
      if (lastEventId !== undefined) {
        frame.id = lastEventId;
      }
      onFrame(frame);
    }
    dataLines = [];
    eventName = '';
  }

  function consumeLine(line: string) {
    if (line === '') {
      dispatchFrame();
      return;
    }
    if (line.startsWith(':')) {
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    switch (field) {
      case 'data': {
        dataLines.push(value);
        break;
      }
      case 'event': {
        eventName = value;
        break;
      }
      case 'id': {
        if (!value.includes('\u0000')) {
          lastEventId = value;
        }
        break;
      }
      default: {
        break;
      }
    }
  }

  return {
    feed(chunk: string) {
      buffer += chunk;
      while (true) {
        const match = /\r\n|\n|\r/.exec(buffer);
        if (!match) {
          return;
        }
        if (match[0] === '\r' && match.index === buffer.length - 1) {
          return;
        }
        const line = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        consumeLine(line);
      }
    },
    reset() {
      buffer = '';
      dataLines = [];
      eventName = '';
      lastEventId = undefined;
    },
  };
}

export interface ConsumeSseStreamOptions {
  url: string;
  ticket: string;
  lastEventId?: string;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  onOpen?: () => void;
  onEvent: (frame: SseFrame) => void;
}

/**
 * 建立一次 SSE 请求并在流结束时返回。调用方负责在断线后按退避重新调用，并在重试时传入
 * 上一次收到的 {@code lastEventId}。
 *
 * @param options 请求与回调配置
 */
export async function consumeSseStream(
  options: ConsumeSseStreamOptions,
): Promise<void> {
  const headers: Record<string, string> = {
    Accept: 'text/event-stream',
    'Cache-Control': 'no-cache',
  };
  if (options.lastEventId) {
    headers['Last-Event-ID'] = options.lastEventId;
  }
  const url = `${options.url}?ticket=${encodeURIComponent(options.ticket)}`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    headers,
    method: 'GET',
    signal: options.signal,
  });
  if (!response.ok) {
    throw new Error(`SSE HTTP ${response.status}`);
  }
  if (!response.body) {
    throw new Error('SSE response has no body');
  }
  options.onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser(options.onEvent);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      parser.feed(decoder.decode(value, { stream: true }));
    }
    parser.feed(decoder.decode());
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // 取消后锁可能已被释放；此处不掩盖原始流异常。
    }
  }
}
