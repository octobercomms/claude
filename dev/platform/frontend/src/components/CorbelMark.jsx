import React from 'react';

// The Corbel+ logomark: three courses, each cantilevering further as it rises.
// Inline rather than <img src="/corbel-logomark.svg"> on purpose — the asset is
// authored with fill="currentColor" (docs/brand/corbel-logomark.svg) so colour
// comes from CSS, which is what lets a tenant's accent drive it later. An <img>
// would freeze it black and throw that away.
//
// The geometry continues october-logomark.svg exactly: bar height 68, gap 46,
// widths stepping down by 82. October takes the first two terms of that
// sequence, Corbel+ takes three. Do not round these to tidy numbers.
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
      <rect x="0" y="0" width="410" height="68" />
      <rect x="0" y="114" width="328" height="68" />
      <rect x="0" y="228" width="246" height="68" />
    </svg>
  );
}
