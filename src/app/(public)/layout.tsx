import type { ReactNode } from 'react';
import { siteMetadata, SitePage } from './SitePage';

export { viewport } from './SitePage';
export const metadata = siteMetadata('en');

export default function PublicLayout({ children }: { children: ReactNode }) {
  return SitePage({ locale: 'en', children });
}
