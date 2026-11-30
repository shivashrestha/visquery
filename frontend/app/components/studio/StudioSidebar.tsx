import type { LucideIcon } from 'lucide-react';

// Shared Studio nav types. The sidebar component that used to live here was
// replaced by StudioTopbar (title-block header) and removed — these types
// are the only thing still shared across StudioInline/StudioTopbar/StudioOverview.
export type StudioSection = 'overview' | 'library' | 'collections' | 'sources' | 'documents' | 'account';

export interface StudioNavItem {
  id: StudioSection;
  label: string;
  icon: LucideIcon;
}
