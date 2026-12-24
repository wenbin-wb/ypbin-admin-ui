import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useMessageStore } from './message';

const api = vi.hoisted(() => ({
  deleteMessage: vi.fn(),
  getMessageList: vi.fn(),
  getRecentMessages: vi.fn(),
  getSseTicket: vi.fn(),
  getUnreadCount: vi.fn(),
  markAllMessagesRead: vi.fn(),
  markMessageRead: vi.fn(),
}));

vi.mock('@vben/hooks', () => ({
  useAppConfig: () => ({ apiURL: 'http://api.example.test' }),
}));
vi.mock('@vben/stores', () => ({
  useUserStore: () => ({ userInfo: { userId: '1' } }),
}));
vi.mock('#/api/system/message', () => api);

const encoder = new TextEncoder();

/** 用 chunk 列表造一个「读完即结束」的响应桩，避免依赖 happy-dom 的 ReadableStream。 */
function responseFromChunks(chunks: string[]): Response {
  let index = 0;
  const reader = {
    read: async () => {
      if (index >= chunks.length) {
        return { done: true as const, value: undefined };
      }
      const value = encoder.encode(chunks[index] ?? '');
      index += 1;
      return { done: false as const, value };
    },
    releaseLock: () => {},
  };
  return {
    body: { getReader: () => reader },
    ok: true,
    status: 200,
  } as unknown as Response;
}

/** 一个在 abort 时 reject 的挂起 fetch：用于模拟长连接存活与主动关闭。 */
function pendingFetch() {
  return vi.fn((_input: unknown, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  });
}

async function flushAsync() {
  for (let i = 0; i < 5; i += 1) {
    await Promise.resolve();
  }
}

describe('message store', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('retries ticket acquisition failure until it connects', async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const store = useMessageStore();
    api.getSseTicket
      .mockRejectedValueOnce(new Error('ticket failed'))
      .mockResolvedValueOnce({ ticket: 'new-ticket' });
    const fetchMock = pendingFetch();
    vi.stubGlobal('fetch', fetchMock);

    await store.startSse();
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.getSseTicket).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    store.closeSse();
    vi.useRealTimers();
  });

  it('cancels pending SSE retry on close', async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const store = useMessageStore();
    api.getSseTicket.mockRejectedValueOnce(new Error('ticket failed'));

    await store.startSse();
    expect(api.getSseTicket).toHaveBeenCalledTimes(1);

    store.closeSse();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(api.getSseTicket).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('synchronizes recent messages and unread count after a single read', async () => {
    setActivePinia(createPinia());
    const store = useMessageStore();
    api.getRecentMessages.mockResolvedValue([
      {
        content: '<p>content</p>',
        createTime: '2026-08-10 10:00:00',
        id: '1',
        messageType: 1,
        readStatus: 1,
        title: 'title',
      },
    ]);
    api.getUnreadCount.mockResolvedValue(0);
    api.markMessageRead.mockResolvedValue(undefined);

    await store.markRead('1');

    expect(api.markMessageRead).toHaveBeenCalledWith('1');
    expect(store.unreadCount).toBe(0);
    expect(store.notifications[0]).toMatchObject({ id: '1', isRead: true });
  });
});

describe('message store：SSE 生命周期', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('★ 主动 closeSse 后不打印 error、不排重连', async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const store = useMessageStore();
    api.getSseTicket.mockResolvedValue({ ticket: 't1' });
    const fetchMock = pendingFetch();
    vi.stubGlobal('fetch', fetchMock);
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    await store.startSse();
    await flushAsync();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    store.closeSse();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(api.getSseTicket).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('★ 正常断线后按退避重连，并携带 Last-Event-ID 断线补推游标', async () => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const store = useMessageStore();
    api.getSseTicket
      .mockResolvedValueOnce({ ticket: 't1' })
      .mockResolvedValueOnce({ ticket: 't2' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        responseFromChunks(['id: 7\nevent: ignored\ndata: 1\n\n']),
      )
      .mockReturnValueOnce(
        new Promise<Response>((_resolve, reject) => {
          setTimeout(
            () => reject(new DOMException('Aborted', 'AbortError')),
            30_000,
          );
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const warnSpy = vi
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    await store.startSse();
    await flushAsync();
    await vi.advanceTimersByTimeAsync(1000);

    expect(api.getSseTicket).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      (fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.headers,
    ).toEqual(expect.objectContaining({ 'Last-Event-ID': '7' }));
    expect(warnSpy).toHaveBeenCalled();
    store.closeSse();
  });
});
