import Link from 'next/link';
import { dateIn, WORDS } from '@/i18n/words';
import type { Locale } from '@/i18n/words';
import { localePath } from '@/publish/surfaces';
import type { PostListItem } from '@/db/queries/posts';
import { postInFolderPath } from '@/lib/taxonomy-slug';

/**
 * A list of posts as a listing page shows it — the tag page and the category page
 * (#242). One component, so the two cannot drift into different lists.
 *
 * ⭐ #218. Given a folder, it is a QUEUE: an ordered list, numbered, in the order
 * it was handed — never re-sorted here — and every link carries the folder, so
 * the post it opens reads next, next, next through it.
 */
export function PostList({ posts, folder, locale = 'en' }: { posts: PostListItem[]; folder?: string; locale?: Locale }) {
  const items = posts.map((post, index) => (
    <li key={post.slug}>
      <h2>
        {folder && <span className="step">{index + 1}</span>}
        <Link href={localePath(locale, folder ? postInFolderPath(post.slug, folder) : `/posts/${post.slug}`)}>{post.title}</Link>
      </h2>
      <p className="meta">
        {dateIn(locale, post.publishedAt)}
        {post.publishedAt && ' · '}
        {WORDS[locale].minutes(post.readingSeconds)}
      </p>
      {post.summary && <p className="summary">{post.summary}</p>}
    </li>
  ));
  return folder ? <ol className="posts queue">{items}</ol> : <ul className="posts">{items}</ul>;
}
