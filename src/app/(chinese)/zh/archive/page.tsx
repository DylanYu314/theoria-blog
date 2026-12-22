import { archiveMeta, ArchiveView } from '@/app/(public)/views/archive';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => archiveMeta('zh');

export default function ChineseArchivePage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return ArchiveView({ locale: 'zh', ...props });
}
