#!/usr/bin/env node
/**
 * 前端「可由机器判定」的约定门禁。
 *
 * 只收高置信度、零歧义的规则——判断性内容仍留在 vben-ui-dev skill 里。
 * 1) views/api 下所有字面量 `$t('key')` 必须在 zh-CN 与 en-US 两份语言包中同时存在
 *    （按运行期命名空间解析，见 packages/locales/src/i18n.ts）；
 * 2) views 下禁止已废弃/已知会出错的弹层 API 写法：
 *      .getData<...>()     —— 上游 5.6 起无泛型参数，typecheck 也会报
 *      .setData({})        —— 新增语义一律 setData(null)，{} 是 truthy
 *      .resetForm() / .resetValidate() —— 统一用 .reset()
 *
 * 用法：node scripts/check-ui-conventions.mjs （有违规退出码 1）
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SCAN_DIRS = ['apps/web-antd/src/views', 'apps/web-antd/src/api'];
const LANGS = ['zh-CN', 'en-US'];
const LOCALE_DIRS = [
  'apps/web-antd/src/locales/langs',
  'packages/locales/src/langs',
];
const DEPRECATED_IN_VIEWS = [
  { name: 'getData 泛型参数（旧写法）', pattern: /\.getData\s*</ },
  {
    name: 'setData({})（新增应为 setData(null)）',
    pattern: /\.setData\(\s*\{\s*\}\s*\)/,
  },
  {
    name: 'resetForm()/resetValidate()（应为 reset()）',
    pattern: /\.reset(?:Form|Validate)\(/,
  },
];

function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|vue)$/.test(entry)) out.push(full);
  }
  return out;
}

function usedKeys(file) {
  const code = readFileSync(file, 'utf8');
  const keys = new Set();
  const matcher = /\$t\(\s*['"]([^'"]+)['"]/g;
  let match;
  while ((match = matcher.exec(code)) !== null) keys.add(match[1]);
  return keys;
}

function loadLang(lang) {
  const messages = {};
  const usedDirs = [];
  for (const base of LOCALE_DIRS) {
    const dir = join(ROOT, base, lang);
    let files;
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    usedDirs.push(base);
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      const ns = file.replace(/\.json$/, '');
      messages[ns] = {
        ...messages[ns],
        ...JSON.parse(readFileSync(join(dir, file), 'utf8')),
      };
    }
  }
  if (usedDirs.length === 0) {
    console.error(`[ui-conventions] ${lang} 一个语言包目录都没扫到 ⇒ 门禁空跑`);
    process.exit(1);
  }
  return messages;
}

function resolve(messages, key) {
  const parts = key.split('.');
  let node = messages;
  for (const part of parts) {
    if (
      node === undefined ||
      node === null ||
      typeof node !== 'object' ||
      !(part in node)
    )
      return false;
    node = node[part];
  }
  return typeof node === 'string';
}

const files = SCAN_DIRS.flatMap((dir) => walk(join(ROOT, dir)));
if (files.length === 0) {
  console.error('[ui-conventions] 一个源文件都没扫到 ⇒ 门禁空跑');
  process.exit(1);
}

let failed = false;

// 1) i18n 键在两种语言里都存在
for (const lang of LANGS) {
  const messages = loadLang(lang);
  const missing = [];
  for (const file of files) {
    for (const key of usedKeys(file)) {
      if (!resolve(messages, key))
        missing.push(`${relative(ROOT, file)} → ${key}`);
    }
  }
  if (missing.length > 0) {
    failed = true;
    console.error(`[ui-conventions] ${lang} 缺失 ${missing.length} 个键：`);
    for (const item of missing) console.error(`  - ${item}`);
  } else {
    console.log(
      `[ui-conventions] ${lang} i18n 键 OK（${files.length} 个文件）`,
    );
  }
}

// 2) views 下的废弃弹层 API
const viewFiles = files.filter(
  (file) => file.includes('/views/') && !/\.(test|spec)\.ts$/.test(file),
);
const deprecated = [];
for (const file of viewFiles) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (
      trimmed.startsWith('//') ||
      trimmed.startsWith('*') ||
      trimmed.startsWith('/*') ||
      trimmed.startsWith('<!--')
    )
      return;
    const code = line.replace(/\/\/.*$/, '');
    for (const rule of DEPRECATED_IN_VIEWS) {
      if (rule.pattern.test(code))
        deprecated.push(`${relative(ROOT, file)}:${index + 1} → ${rule.name}`);
    }
  });
}
if (deprecated.length > 0) {
  failed = true;
  console.error(`[ui-conventions] 发现 ${deprecated.length} 处废弃 API：`);
  for (const item of deprecated) console.error(`  - ${item}`);
} else {
  console.log('[ui-conventions] 废弃弹层 API OK');
}

process.exit(failed ? 1 : 0);
