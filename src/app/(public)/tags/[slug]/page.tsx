import { tagMeta, TagView } from '../../views/tags';
import type { Params } from '../../views/tags';

export const dynamic = 'force-dynamic';

export const generateMetadata = (props: Params) => tagMeta('en', props);

export default function TagPage(props: Params) {
  return TagView({ locale: 'en', ...props });
}
