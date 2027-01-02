import React from 'react';

// The Corbel+ logomark: three courses, each cantilevering further as it rises.
// Inline rather than <img src="/corbel-logomark.svg"> on purpose — the asset is
// authored with fill="currentColor" (docs/brand/corbel-logomark.svg) so colour
// comes from CSS, which is what lets a tenant's accent drive it later. An <img>
// would freeze it black and throw that away.
//
// The geometry continues october-logomark.svg exactly: bar height 68, gap 46,
// widths stepping down by 82 (410, 328, 246). October takes the first two terms
// of that sequence, Corbel+ takes three.
//
// The ends are cut on the diagonal those widths already describe: 82 across per
// 114 down, which is 48.91 over one bar's 68 height, rounded to 49. One angle
// governs both the step and the cut, so the three ends land on a single line and
// the shape reads as a bracket projecting from the flush left edge. Square ends
// read as left-aligned text lines once the mark is down at icon sizes.
//
// These numbers are a sequence, not arbitrary. Do not round them to tidier ones,
// and do not change 49 without changing the width step with it. A guard asserts
// this file and docs/brand/corbel-logomark.svg still hold the same points.
export default function CorbelMark({ height = 26, className, title = 'Corbel+' }) {
  return (
    <svg
      viewBox="0 0 410 296"
      height={height}
      width={height * (410 / 296)}
      fill="currentColor"
      className={className}
      role="img"
      aria-label={title}
      style={{ display: 'block' }}
    >
      <polygon points="0,0 410,0 361,68 0,68" />
      <polygon points="0,114 328,114 279,182 0,182" />
      <polygon points="0,228 246,228 197,296 0,296" />
    </svg>
  );
}
