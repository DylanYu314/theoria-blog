import { NotFoundContent } from '@/app/(public)/NotFoundContent';

/** ⛔ #250, as the English one: the layout around this already draws the nav. */
export default function ChineseNotFound() {
  return <NotFoundContent locale="zh" />;
}
