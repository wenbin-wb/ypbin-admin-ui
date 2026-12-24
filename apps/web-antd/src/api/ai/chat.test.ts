import { describe, expect, it } from 'vitest';

import { sseDataValue } from './chat';

describe('sseDataValue（SSE data 行取值）', () => {
  it('兼容 Spring 7.1 的 `data: `（冒号后一个空格）', () => {
    expect(sseDataValue('data: 你好')).toBe('你好');
  });

  it('兼容旧格式 `data:`（无空格）', () => {
    expect(sseDataValue('data:你好')).toBe('你好');
  });

  it('按规范只剥离一个前导空格，正文自身空格要保留', () => {
    expect(sseDataValue('data:  缩进保留')).toBe(' 缩进保留');
    expect(sseDataValue('data: ')).toBe('');
  });
});
