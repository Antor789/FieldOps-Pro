import { useCallback } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { Route, RouteStop } from '../types/routes';
import { INITIAL_ROUTES } from '../data/mockRouteData';

interface RoutesState {
  routes: Route[];
  selectedRouteId: string;
  setSelectedRouteId: (id: string) => void;
  updateRouteStops: (routeId: string, updatedStops: RouteStop[]) => void;
  saveOptimizedRoute: (
    routeId: string,
    optimizedStops: RouteStop[],
    savings: any,
    optDistKm: number,
    optTimeMins: number
  ) => void;
  markRouteShared: (routeId: string, shareUrl: string) => void;
}

export const useRoutesStore = create<RoutesState>()(
  persist(
    (set) => ({
      routes: INITIAL_ROUTES,
      selectedRouteId: INITIAL_ROUTES[0].id,
      setSelectedRouteId: (id) => set({ selectedRouteId: id }),
      updateRouteStops: (routeId, updatedStops) =>
        set((state) => ({
          routes: state.routes.map((r) =>
            r.id === routeId ? { ...r, stops: updatedStops } : r
          ),
        })),
      saveOptimizedRoute: (routeId, optimizedStops, savings, optDistKm, optTimeMins) =>
        set((state) => ({
          routes: state.routes.map((r) =>
            r.id === routeId
              ? {
                  ...r,
                  stops: optimizedStops,
                  isOptimized: true,
                  totalDistanceKm: optDistKm,
                  totalTimeMins: optTimeMins,
                  optimizationSavings: savings,
                }
              : r
          ),
        })),
      markRouteShared: (routeId, shareUrl) =>
        set((state) => ({
          routes: state.routes.map((r) =>
            r.id === routeId
              ? { ...r, sharedLink: shareUrl, sharedAt: new Date().toISOString() }
              : r
          ),
        })),
    }),
    {
      name: 'fieldops_routes_store_v1',
      storage: createJSONStorage(() => localStorage),
    }
  )
);

export function useRoutes() {
  const {
    routes,
    selectedRouteId,
    setSelectedRouteId,
    updateRouteStops,
    saveOptimizedRoute,
    markRouteShared,
  } = useRoutesStore();

  const selectedRoute = routes.find((r) => r.id === selectedRouteId) || routes[0];

  const selectRoute = useCallback(
    (id: string) => {
      setSelectedRouteId(id);
    },
    [setSelectedRouteId]
  );

  const shareRoute = useCallback(
    async (routeId: string, channel: 'SMS' | 'WHATSAPP' = 'SMS'): Promise<string> => {
      const targetRoute = routes.find((r) => r.id === routeId) || selectedRoute;
      const shareUrl = `https://fieldopspro.bd/r/${routeId.slice(-6)}`;
      const message = `[FieldOps Pro] Hi ${targetRoute.technicianName}, your optimized Dhaka route for today (${targetRoute.stops.length} jobs, ${targetRoute.totalDistanceKm}km): ${shareUrl}`;

      markRouteShared(routeId, shareUrl);

      if (channel === 'WHATSAPP' && typeof window !== 'undefined') {
        const encoded = encodeURIComponent(message);
        window.open(`https://wa.me/?text=${encoded}`, '_blank');
      }

      return shareUrl;
    },
    [routes, selectedRoute, markRouteShared]
  );

  return {
    routes,
    selectedRoute,
    selectRoute,
    updateRouteStops,
    saveOptimizedRoute,
    shareRoute,
  };
}
