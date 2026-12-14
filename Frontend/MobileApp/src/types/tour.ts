import type { POI } from '@/services/poiService';

export interface PublishedTour {
  tour_id: string;
  version: number;
  zone_id: string;
  zone_name: string;
  name: string;
  poi_ids: string[];
  description?: string;
  duration_minutes?: number | null;
  names?: Record<string, string>;
  stop_notes?: Record<string, string>;
}

export interface TourSession {
  id: string;
  tour: PublishedTour;
  stops: POI[];
  outcomes: Record<string, 'heard' | 'skipped'>;
  position: number;
  locale?: string;
}
