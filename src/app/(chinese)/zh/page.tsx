import { homeMeta, HomeView } from '@/app/(public)/views/home';

/** ⛔ Same three rules as the post page. No generateStaticParams, no build-time read. */
export const dynamic = 'force-dynamic';

export const generateMetadata = () => homeMeta('zh');

export default function ChineseHomePage() {
  return HomeView({ locale: 'zh' });
}
