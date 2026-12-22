import type { ReactNode } from 'react';
import { siteMetadata, SitePage } from '@/app/(public)/SitePage';

export { viewport } from '@/app/(public)/SitePage';
export const metadata = siteMetadata('zh');

export default function ChineseLayout({ children }: { children: ReactNode }) {
  return SitePage({ locale: 'zh', children });
}
