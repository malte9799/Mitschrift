import type { FolderDef } from '@/storage';
import { DEFAULT_FOLDER_ICON, FOLDER_ICONS } from './folderIcons';

/** Farbe eines Ordners als Attribute: Farbtöne der Tags folgen dem Theme, eigene Farben stehen direkt im Stil. */
export function folderColor(color: string | undefined): { 'data-color'?: string; style?: React.CSSProperties } {
  if (!color) return {};
  return color.startsWith('#') ? { style: { '--tag': color } as React.CSSProperties } : { 'data-color': color };
}

/** Symbol eines Ordners in seiner Farbe; ohne eigenes Aussehen der schlichte Ordner. */
export function FolderIcon({ def, className = '' }: { def?: Pick<FolderDef, 'icon' | 'color'>; className?: string }) {
  const { icon: Glyph } = FOLDER_ICONS[def?.icon ?? DEFAULT_FOLDER_ICON] ?? FOLDER_ICONS[DEFAULT_FOLDER_ICON];
  return (
    <span className={`folder-ico ${className}`} aria-hidden="true" {...folderColor(def?.color)}>
      <Glyph strokeWidth={2} />
    </span>
  );
}
