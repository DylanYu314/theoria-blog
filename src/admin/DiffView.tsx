import { wordDiff } from '@/lib/word-diff';

/**
 * ⭐ #317. A word diff as text a person reads: removed words struck through, added words
 * marked, everything else as it was. `<del>` and `<ins>` carry the meaning, so it reads
 * the same to a screen reader and with the stylesheet off — the colours only repeat it.
 */
export function DiffView({ before, after }: { before: string; after: string }) {
  const parts = wordDiff(before, after);
  if (parts.every((p) => p.kind === 'same')) return <p className="hint">No difference.</p>;
  return (
    <div className="diff">
      {parts.map((part, i) =>
        part.kind === 'added' ? <ins key={i}>{part.text}</ins> : part.kind === 'removed' ? <del key={i}>{part.text}</del> : <span key={i}>{part.text}</span>,
      )}
    </div>
  );
}
