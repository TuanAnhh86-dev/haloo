export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-grid place-items-center rounded-2xl bg-[var(--message-outgoing)] text-[var(--bubble-sent-text)] shadow-[var(--shadow-soft)] ${className}`}
    >
      <svg
        aria-label="Haloo"
        className="size-[58%]"
        fill="currentColor"
        role="img"
        viewBox="0 0 64 64"
      >
        <path d="M16 12C13.8 12 12 13.8 12 16v22c0 2.2 1.8 4 4 4h9c2.2 0 4-1.8 4-4v-5h6v15c0 2.2 1.8 4 4 4h9c2.2 0 4-1.8 4-4V26c0-2.2-1.8-4-4-4h-9c-2.2 0-4 1.8-4 4v3h-6V16c0-2.2-1.8-4-4-4h-9z" />
      </svg>
    </span>
  );
}
