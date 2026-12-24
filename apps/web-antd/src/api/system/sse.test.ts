import type { SseFrame } from './sse';

import { describe, expect, it, vi } from 'vitest';

import { consumeSseStream, createSseParser } from './sse';

describe('createSseParser', () => {
  it('解析事件名、id 与多行 data，并兼容 data: 冒号后空格', () => {
    const frames: SseFrame[] = [];
    const parser = createSseParser((frame) => frames.push(frame));
    parser.feed(
      'id: 7\r\nevent: message-unread\r\ndata: 你好\r\ndata:  世界\r\n\r\n',
    );
    expect(frames).toEqual([
      { data: '你好\n 世界', event: 'message-unread', id: '7' },
    ]);
  });

  it('处理 CRLF 跨 chunk 与注释心跳，不把注释当事件', () => {
    const frames: SseFrame[] = [];
    const parser = createSseParser((frame) => frames.push(frame));
    parser.feed(': keep-alive\r');
    parser.feed('\n\r\ndata: 1\r');
    parser.feed('\n\r\n');
    expect(frames).toEqual([{ data: '1' }]);
  });
});

describe('consumeSseStream', () => {
  it('携带一次性票据与 Last-Event-ID 请求头，并回传帧', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('id: 9\nevent: message-unread\ndata: 1\n\n'),
        );
        controller.close();
      },
    });
    const response = {
      body,
      ok: true,
      status: 200,
    } as unknown as Response;
    const fetchImpl = vi.fn().mockResolvedValue(response);
    const frames: SseFrame[] = [];
    const controller = new AbortController();

    await consumeSseStream({
      url: 'http://api.example.test/system/ypbin/sse/subscribe',
      ticket: 'ticket 1',
      lastEventId: '8',
      signal: controller.signal,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onEvent: (frame) => frames.push(frame),
    });

    expect(fetchImpl).toHaveBeenCalledWith(
      'http://api.example.test/system/ypbin/sse/subscribe?ticket=ticket%201',
      expect.objectContaining({
        headers: expect.objectContaining({ 'Last-Event-ID': '8' }),
        method: 'GET',
      }),
    );
    expect(frames).toEqual([{ data: '1', event: 'message-unread', id: '9' }]);
  });
});
