import React from 'react';

// ListDetail / Workbench (L5) — a list on the left, detail on the right. The
// shape behind transcripts, video projects, and (once lifted out of their
// modals) journalists, contacts, keywords and campaigns. Layout only; the
// parent owns list + selection state and passes the two sides as nodes.
//   sidebar — a fixed-width list column (a picker rail) instead of the
//             balanced two-pane split; use it when the left is a short list.
//   detailRight — the mirror of sidebar: a wide list and a fixed 400px detail
//             column. Use it when the LIST is the dense side, carrying a
//             sentence per row. Open calls needs it; the balanced split gives
//             each side about 550px in the real content well, which truncates
//             the stored match reasoning that is the whole point of that
//             screen. The variant class existed in index.css for a fortnight
//             with no prop to reach it, so the screen shipped on the split the
//             CSS comment itself rejects.
export default function ListDetail({ list, detail, sidebar = false, detailRight = false }) {
  const variant = sidebar ? ' ds-workbench--sidebar'
    : detailRight ? ' ds-workbench--detail-right' : '';
  return (
    <div className={'ds-workbench' + variant}>
      {list}
      {detail}
    </div>
  );
}
