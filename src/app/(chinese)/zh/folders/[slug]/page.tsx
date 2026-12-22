import { folderMeta, FolderView } from '@/app/(public)/views/folders';
import type { Params } from '@/app/(public)/views/folders';

export const dynamic = 'force-dynamic';

export const generateMetadata = (props: Params) => folderMeta('zh', props);

export default function ChineseFolderPage(props: Params) {
  return FolderView({ locale: 'zh', ...props });
}
