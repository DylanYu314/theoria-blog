import { homeMeta, HomeView } from './views/home';

/** ⛔ Same three rules as the post page. No generateStaticParams, no build-time read. */
export const dynamic = 'force-dynamic';

export const generateMetadata = () => homeMeta('en');

export default function HomePage() {
  return HomeView({ locale: 'en' });
}
