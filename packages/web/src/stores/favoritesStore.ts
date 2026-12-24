import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface FavoriteGif {
  id: string;
  url: string;
  previewUrl: string;
  title: string;
  width?: number;
  height?: number;
}

interface FavoritesState {
  favoriteGifs: FavoriteGif[];
  favoriteStickerIds: string[];
  favoriteSoundIds: string[];
  toggleFavoriteGif: (gif: FavoriteGif) => void;
  toggleFavoriteSticker: (stickerId: string) => void;
  toggleFavoriteSound: (soundId: string) => void;
}

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set) => ({
      favoriteGifs: [],
      favoriteStickerIds: [],
      favoriteSoundIds: [],

      toggleFavoriteGif: (gif) =>
        set((state) => {
          const exists = state.favoriteGifs.some((g) => g.url === gif.url || g.id === gif.id);
          return {
            favoriteGifs: exists
              ? state.favoriteGifs.filter((g) => g.url !== gif.url && g.id !== gif.id)
              : [gif, ...state.favoriteGifs].slice(0, 120),
          };
        }),

      toggleFavoriteSticker: (stickerId) =>
        set((state) => {
          const exists = state.favoriteStickerIds.includes(stickerId);
          return {
            favoriteStickerIds: exists
              ? state.favoriteStickerIds.filter((id) => id !== stickerId)
              : [stickerId, ...state.favoriteStickerIds],
          };
        }),

      toggleFavoriteSound: (soundId) =>
        set((state) => {
          const exists = state.favoriteSoundIds.includes(soundId);
          return {
            favoriteSoundIds: exists
              ? state.favoriteSoundIds.filter((id) => id !== soundId)
              : [soundId, ...state.favoriteSoundIds],
          };
        }),
    }),
    {
      name: 'balacopapo-favorites-v1',
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
