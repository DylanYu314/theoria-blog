import { archiveMeta, ArchiveView } from '../views/archive';

export const dynamic = 'force-dynamic';

export const generateMetadata = () => archiveMeta('en');

export default function ArchivePage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return ArchiveView({ locale: 'en', ...props });
}
