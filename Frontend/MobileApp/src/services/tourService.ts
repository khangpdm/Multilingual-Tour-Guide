import type { PublishedTour } from '@/types/tour';
import { httpGet } from './httpClient';
import { listOfflineInstalls } from './offlineService';

export async function loadTourCatalog() {
  const installed = await listOfflineInstalls().catch(() => []);
  const offline = new Map<string, PublishedTour>();
  for (const pack of installed) {
    for (const tour of pack.tours ?? []) {
      if ((offline.get(tour.tour_id)?.version ?? 0) < tour.version) {
        offline.set(tour.tour_id, tour);
      }
    }
  }
  try {
    const { tours } = await httpGet<{ tours: PublishedTour[] }>('/tours');
    return { tours, installed, online: true };
  } catch {
    return { tours: [...offline.values()], installed, online: false };
  }
}
