import React, { useState } from 'react';
import styles from './CollapsibleSection.module.css';

interface CollapsibleSectionProps {
  readonly title: string;
  readonly subtitle?: React.ReactNode;
  readonly rightSlot?: React.ReactNode;
  readonly defaultOpen?: boolean;
  readonly hasActiveEdits?: boolean;
  readonly categoryHue?: number;
  readonly children: React.ReactNode;
}

function inferCategoryHue(title: string): number {
  const t = title.toLowerCase();
  if (t.includes('transform') || t.includes('size') || t.includes('title') || t.includes('text')) return 216;
  if (t.includes('appearance') || t.includes('speed') || t.includes('opacity')) return 196;
  if (t.includes('crop') || t.includes('trim')) return 38;
  if (t.includes('mask') || t.includes('key') || t.includes('chroma')) return 268;
  if (t.includes('color') || t.includes('grade') || t.includes('finisher') || t.includes('lut')) return 340;
  if (t.includes('upscale') || t.includes('rife')) return 152;
  if (t.includes('audio') || t.includes('sound') || t.includes('voice') || t.includes('caption') || t.includes('silence') || t.includes('duck')) return 174;
  if (t.includes('note') || t.includes('prompt') || t.includes('shot')) return 46;
  return 218;
}

export function CollapsibleSection({
  title,
  subtitle,
  rightSlot,
  defaultOpen = true,
  hasActiveEdits = false,
  categoryHue,
  children,
}: CollapsibleSectionProps): React.ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  const hue = categoryHue ?? inferCategoryHue(title);

  return (
    <div
      className={styles.section}
      style={{ '--cat-h': String(hue) } as React.CSSProperties}
    >
      <div className={`${styles.headerRow} ${open ? styles.headerRowOpen : ''}`}>
        <button
          type="button"
          className={styles.toggleBtn}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className={styles.chevron}>{open ? '▾' : '▸'}</span>
          <span>{title}</span>
          {hasActiveEdits && <span className={styles.activeDot} title="Contains active edits" />}
          {subtitle !== undefined && <span className={styles.subtitle}>{subtitle}</span>}
        </button>
        {rightSlot}
      </div>
      {open && <div className={styles.body}>{children}</div>}
    </div>
  );
}
