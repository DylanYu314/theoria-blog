import { folderMeta, FolderView } from '../../views/folders';
import type { Params } from '../../views/folders';

export const dynamic = 'force-dynamic';

export const generateMetadata = (props: Params) => folderMeta('en', props);

export default function FolderPage(props: Params) {
  return FolderView({ locale: 'en', ...props });
}
