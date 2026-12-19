/** Eigene Symbole der Handschrift-Leiste (im Stil von ui/Icon.tsx), solange es sie dort nicht gibt. */
const P = {
  eraser: (
    <>
      <path d="M8 20h12" />
      <path d="M5.5 14.5 14 6a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8l-2.5-2.5a2 2 0 0 1 0-2z" />
      <path d="M9 11l5.5 5.5" />
    </>
  ),
  lasso: (
    <>
      <path d="M12 4C7 4 3.5 6.5 3.5 10s3.5 6 8.5 6 8.5-2.5 8.5-6S17 4 12 4z" strokeDasharray="3 2.5" />
      <path d="M8 16.5c-.6 1.6-1.6 3-3 3.5" />
    </>
  ),
  finger: (
    <>
      <path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11" />
      <path d="M12 10.5a1.5 1.5 0 0 1 3 0V12M15 11.5a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.7-2.3L4 16.5a1.6 1.6 0 0 1 2.4-2L9 17V11" />
    </>
  ),
  pages: (
    <>
      <rect x="3.5" y="3.5" width="7" height="9" rx="1.2" />
      <rect x="13.5" y="3.5" width="7" height="9" rx="1.2" />
      <rect x="3.5" y="15.5" width="7" height="5" rx="1.2" />
      <rect x="13.5" y="15.5" width="7" height="5" rx="1.2" />
    </>
  ),
  pen: (
    <>
      <path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z" />
      <path d="M14.5 6.5l3 3" />
    </>
  ),
  page: (
    <>
      <path d="M6 3.5h9l3.5 3.5v13.5H6z" />
      <path d="M15 3.5V7h3.5M9 12h6M9 15.5h6" />
    </>
  ),
} as const;

export type InkIconName = keyof typeof P;

export function InkIcon({ name }: { name: InkIconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {P[name]}
    </svg>
  );
}
