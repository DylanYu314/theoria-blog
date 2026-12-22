import { DEFAULT_LOCALE } from '@/publish/surfaces';

/**
 * ⭐ #348. The site's own words, in each language a reader can have. My posts are in the
 * database; this is everything around them.
 *
 * ⛔ Typed from the English, so a word added there and forgotten here does not compile.
 * Safe in the browser: strings and small functions, nothing of the server.
 */
export type Locale = 'en' | 'zh';

export const LOCALES: readonly Locale[] = ['en', 'zh'];

/** ADR-0005 D1. The address says /zh; the language is simplified Chinese. */
export const HTML_LANG: Record<Locale, string> = { en: 'en', zh: 'zh-Hans' };

export const otherLocale = (locale: Locale): Locale => (locale === 'en' ? 'zh' : 'en');

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const en = {
  /** What this language calls itself: the link TO it, on the other one's page. */
  itself: 'English',
  tagline: 'Writing about software, systems, and what I learn building them.',
  nav: { label: 'Site', home: 'Home', archive: 'Archive', search: 'Search' },
  privacy: 'Privacy',
  posts: (n: number) => count(n, 'post', 'posts'),
  minutes: (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min read`,
  words: (n: number) => `${n} words`,
  empty: 'Nothing published yet.',
  allPosts: (n: number) => `All ${n} posts, by month →`,
  archive: {
    title: 'Archive',
    description: 'Every post, by the month it was published.',
    lede: (n: number, byTitle: boolean) => `${count(n, 'post', 'posts')}, ${byTitle ? 'by title' : 'by the month each was published'}.`,
    browse: 'Browse: ',
    folders: 'Folders, in reading order',
  },
  year: (y: number) => `${y}`,
  sort: { label: 'Sort by', date: 'Newest first', title: 'By title' },
  tags: { title: 'Tags', lede: 'Every tag, with how many posts carry it.', one: (name: string) => `Posts tagged ${name}.` },
  categories: { title: 'Categories', lede: 'Every category, with how many posts are in it.', one: (name: string) => `Posts in ${name}.` },
  folders: {
    title: 'Folders',
    lede: 'Posts gathered into an order to read them in.',
    kicker: 'Folder',
    inOrder: (n: number) => `${count(n, 'post', 'posts')}, in the order to read them`,
    place: (position: number, total: number) => `${position} of ${total}`,
    of: (n: number): string => (n === 1 ? 'In the folder ' : 'In the folders '),
    between: ', ',
    more: (name: string) => `More in ${name}`,
  },
  post: {
    inCategory: ' · in ',
    contents: 'Contents',
    related: 'Related',
    more: 'More posts',
    previous: '← Previous',
    next: 'Next →',
    back: '← All posts',
  },
  search: {
    title: 'Search',
    ask: 'What are you looking for?',
    hint: 'A word from the title or the body',
    button: 'Search',
    start: 'Type something and press Search.',
    unusable: 'There was nothing searchable in that. Try a word rather than punctuation.',
    none: (query: string) => `Nothing matched “${query}”.`,
    found: (n: number) => `${count(n, 'post', 'posts')}, best match first`,
    tooMany: (seconds: number) => `That is a lot of searches in a minute. Try again in ${count(seconds, 'second', 'seconds')}.`,
  },
  notFound: {
    tab: 'Not found',
    title: 'Nothing here',
    before: 'That page does not exist, or no longer does. The ',
    link: 'latest posts',
    after: ' are on the home page, or search for what you were looking for:',
    label: 'Search the blog',
  },
  theme: { label: 'Theme', system: 'Auto', light: 'Light', dark: 'Dark' },
  like: {
    like: '♡ Like',
    liked: '♥ Liked',
    count: (n: number) => count(n, 'like', 'likes'),
    failed: 'That did not go through — try again in a while.',
  },
  share: { nav: 'Share this post', label: 'Share', email: 'Email', more: 'Share…', copy: 'Copy link', copied: 'Copied' },
  code: { label: 'Copy code', copy: 'Copy', copied: 'Copied', refused: 'Press Ctrl+C' },
  image: { dialog: 'Enlarged image', close: 'Close', open: (alt: string) => (alt ? `Enlarge image: ${alt}` : 'Enlarge image') },
  progress: 'Reading progress',
};

export type Words = typeof en;

const zh: Words = {
  itself: '中文',
  tagline: '写软件、写系统，也写我在动手做的过程中学到的东西。',
  nav: { label: '网站导航', home: '首页', archive: '归档', search: '搜索' },
  privacy: '隐私政策（英文）',
  posts: (n) => `${n} 篇文章`,
  minutes: (seconds) => `阅读约 ${Math.max(1, Math.round(seconds / 60))} 分钟`,
  words: (n) => `${n} 字`,
  empty: '还没有发布文章。',
  allPosts: (n) => `按月份查看全部 ${n} 篇文章 →`,
  archive: {
    title: '归档',
    description: '全部文章，按发布月份排列。',
    lede: (n, byTitle) => `共 ${n} 篇文章，${byTitle ? '按标题排列' : '按发布月份排列'}。`,
    browse: '浏览：',
    folders: '合集（按阅读顺序）',
  },
  year: (y) => `${y} 年`,
  sort: { label: '排序方式', date: '最新在前', title: '按标题' },
  tags: { title: '标签', lede: '全部标签，以及各自的文章数。', one: (name) => `标签为“${name}”的文章。` },
  categories: { title: '分类', lede: '全部分类，以及各自的文章数。', one: (name) => `“${name}”分类下的文章。` },
  folders: {
    title: '合集',
    lede: '按阅读顺序整理好的文章。',
    kicker: '合集',
    inOrder: (n) => `共 ${n} 篇文章，按阅读顺序排列`,
    place: (position, total) => `第 ${position} 篇，共 ${total} 篇`,
    of: () => '收录于合集：',
    between: '、',
    more: (name) => `“${name}”中的其他文章`,
  },
  post: {
    inCategory: ' · 分类：',
    contents: '目录',
    related: '相关文章',
    more: '其他文章',
    previous: '← 上一篇',
    next: '下一篇 →',
    back: '← 全部文章',
  },
  search: {
    title: '搜索',
    ask: '想找什么？',
    hint: '标题或正文中的词',
    button: '搜索',
    start: '输入内容，然后点击“搜索”。',
    unusable: '输入的内容无法搜索。请输入文字，而不是标点符号。',
    none: (query) => `没有找到与“${query}”匹配的文章。`,
    found: (n) => `找到 ${n} 篇文章，最相关的在前`,
    tooMany: (seconds) => `一分钟内的搜索次数过多，请在 ${seconds} 秒后重试。`,
  },
  notFound: {
    tab: '页面不存在',
    title: '页面不存在',
    before: '这个页面不存在，或者已经删除。可以去首页看看',
    link: '最新文章',
    after: '，或者搜索想找的内容：',
    label: '搜索博客',
  },
  theme: { label: '主题', system: '自动', light: '浅色', dark: '深色' },
  like: { like: '♡ 喜欢', liked: '♥ 已喜欢', count: (n) => `${n} 个喜欢`, failed: '没有成功，请稍后再试。' },
  share: { nav: '分享这篇文章', label: '分享', email: '邮件', more: '分享…', copy: '复制链接', copied: '已复制' },
  code: { label: '复制代码', copy: '复制', copied: '已复制', refused: '请按 Ctrl+C' },
  image: { dialog: '放大的图片', close: '关闭', open: (alt) => (alt ? `放大图片：${alt}` : '放大图片') },
  progress: '阅读进度',
};

export const WORDS: Record<Locale, Words> = { en, zh };

const DATES: Record<Locale, string> = { en: 'en-GB', zh: 'zh-CN' };

export type DateShape = 'full' | 'day' | 'month' | 'monthAndYear';
const SHAPES: Record<DateShape, Intl.DateTimeFormatOptions> = {
  full: { day: 'numeric', month: 'long', year: 'numeric' },
  day: { day: 'numeric', month: 'short' },
  month: { month: 'long' },
  monthAndYear: { month: 'short', year: 'numeric' },
};

/** ⚠️ UTC, so a date does not depend on the server's zone. Empty for a post with none. */
export function dateIn(locale: Locale, seconds: number | null, shape: DateShape = 'full'): string {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleDateString(DATES[locale], { ...SHAPES[shape], timeZone: 'UTC' });
}

/** A locale from the database, as one there are words for. */
export const asLocale = (locale: string): Locale => (LOCALES as readonly string[]).includes(locale) ? (locale as Locale) : (DEFAULT_LOCALE as Locale);
