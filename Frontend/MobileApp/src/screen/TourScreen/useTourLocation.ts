import { haversineDistance } from '@/data/pois';
import type { POI } from '@/services/poiService';
import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

type LocationState = { status: 'off' | 'finding' | 'unavailable' | 'ready'; distance?: number };

export function useTourLocation(
  enabled: boolean,
  stop: POI | undefined,
  arrived: () => boolean,
  left: () => void
) {
  const callbacks = useRef({ arrived, left });
  useEffect(() => {
    callbacks.current = { arrived, left };
  }, [arrived, left]);
  const [state, setState] = useState<LocationState>({ status: 'off' });
  const lat = stop?.lat;
  const lng = stop?.lng;
  const poiId = stop?.id;
  const radius = stop?.geofence_radius_m || 30;

  useFocusEffect(
    useCallback(() => {
      if (!enabled || lat === undefined || lng === undefined || !poiId) {
        setState({ status: 'off' });
        return;
      }
      let open = true;
      let generation = 0;
      let subscription: Location.LocationSubscription | undefined;
      let enteredAt: number | undefined;
      let outsideAt: number | undefined;
      let lastFix = 0;
      let wasInside = false;
      const stopWatching = () => {
        generation += 1;
        subscription?.remove();
        subscription = undefined;
        enteredAt = undefined;
        outsideAt = undefined;
        lastFix = 0;
      };

      const watch = async () => {
        stopWatching();
        const watching = generation;
        const active = () => open && watching === generation;
        setState({ status: 'finding' });
        try {
          const permission = await Location.getForegroundPermissionsAsync();
          if (!active()) return;
          if (!permission.granted) {
            setState({ status: 'unavailable' });
            return;
          }
          const next = await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: 1000,
              distanceInterval: 0,
              mayShowUserSettingsDialog: false,
            },
            ({ coords, timestamp }) => {
              if (!active() || AppState.currentState !== 'active' || timestamp <= lastFix) return;
              if (timestamp - lastFix > 6000 || Date.now() - timestamp > 6000) {
                enteredAt = undefined;
                outsideAt = undefined;
              }
              lastFix = timestamp;
              const accuracy = coords.accuracy;
              if (
                accuracy == null ||
                accuracy > Math.min(radius, 30) ||
                Date.now() - timestamp > 6000
              ) {
                enteredAt = undefined;
                outsideAt = undefined;
                setState({ status: 'finding' });
                return;
              }
              const distance = haversineDistance(coords.latitude, coords.longitude, lat, lng);
              setState({ status: 'ready', distance });
              if (distance <= radius) {
                outsideAt = undefined;
                enteredAt ??= timestamp;
                if (timestamp - enteredAt >= 3000) {
                  wasInside = true;
                  callbacks.current.arrived();
                }
              } else {
                enteredAt = undefined;
                if (distance > radius + Math.max(10, accuracy)) {
                  outsideAt ??= timestamp;
                  if (wasInside && timestamp - outsideAt >= 3000) {
                    wasInside = false;
                    callbacks.current.left();
                  }
                } else {
                  outsideAt = undefined;
                }
              }
            },
            () => {
              if (active()) setState({ status: 'unavailable' });
            }
          );
          if (active()) subscription = next;
          else next.remove();
        } catch {
          if (active()) setState({ status: 'unavailable' });
        }
      };

      if (AppState.currentState === 'active') void watch();
      const appState = AppState.addEventListener('change', (status) => {
        if (status === 'active') void watch();
        else stopWatching();
      });
      return () => {
        open = false;
        stopWatching();
        appState.remove();
      };
    }, [enabled, lat, lng, poiId, radius])
  );

  return state;
}
