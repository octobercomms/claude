import { useEffect } from 'react';

// The product name as a person reads it, so the plus is part of it. Code
// identifiers stay `corbel`; this is not one, it is the browser tab.
const BASE = 'Corbel+';

export default function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} — ${BASE}` : BASE;
    return () => { document.title = BASE; };
  }, [title]);
}
