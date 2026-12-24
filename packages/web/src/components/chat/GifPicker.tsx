import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useFavoritesStore } from '../../stores/favoritesStore';
import type { GifResult } from '@backspace/shared';

interface GifPickerProps {
  onGifSelect: (url: string) => void;
  /**
   * Mobile rendering: drop the desktop fixed dimensions and let the picker
   * fill its parent (a bottom sheet that controls width + max-height).
   */
  mobile?: boolean;
}

export function GifPicker({ onGifSelect, mobile = false }: GifPickerProps) {
  const { t } = useTranslation(['chat']);
  const [tab, setTab] = useState<'browse' | 'favorites'>('browse');
  const favoriteGifs = useFavoritesStore((s) => s.favoriteGifs);
  const toggleFavoriteGif = useFavoritesStore((s) => s.toggleFavoriteGif);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [results, setResults] = useState<GifResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [nextPos, setNextPos] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  // Debounce search query
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(query);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  // Fetch results when debounced query changes
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setResults([]);
    setNextPos('');

    const fetchGifs = async () => {
      try {
        const data = debouncedQuery.trim()
          ? await api.gif.search(debouncedQuery.trim(), 30)
          : await api.gif.trending(30);
        if (!cancelled) {
          setResults(data.results);
          setNextPos(data.next);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    };
    fetchGifs();
    return () => { cancelled = true; };
  }, [debouncedQuery]);

  // Infinite scroll
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || loadingMore || !nextPos) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
      setLoadingMore(true);
      const fetchMore = async () => {
        try {
          const data = debouncedQuery.trim()
            ? await api.gif.search(debouncedQuery.trim(), 30, nextPos)
            : await api.gif.trending(30, nextPos);
          setResults((prev) => [...prev, ...data.results]);
          setNextPos(data.next);
        } finally {
          setLoadingMore(false);
        }
      };
      fetchMore();
    }
  }, [loadingMore, nextPos, debouncedQuery]);

  // Prevent keyboard events from bubbling
  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  // Mobile: fill parent (sheet sets width + max-height). Desktop: fixed dims
  // matching the legacy popover footprint.
  const rootClass = mobile
    ? 'flex flex-col flex-1 min-h-0 w-full'
    : 'flex flex-col h-[390px] w-[390px]';

  const displayedGifs: GifResult[] = tab === 'favorites'
    ? favoriteGifs
        .filter((g) => !debouncedQuery.trim() || g.title.toLowerCase().includes(debouncedQuery.trim().toLowerCase()))
        .map((g) => ({
          id: g.id,
          url: g.url,
          previewUrl: g.previewUrl,
          title: g.title,
          width: g.width ?? 0,
          height: g.height ?? 0,
        }))
    : results;

  return (
    <div className={rootClass} onKeyDown={handleKeyDown}>
      {/* Tabs + Search */}
      <div className="px-3 pt-2 pb-1.5 shrink-0 space-y-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('browse')}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              tab === 'browse'
                ? 'bg-accent-primary text-white'
                : 'text-txt-secondary hover:text-txt-primary hover:bg-interactive-hover'
            }`}
          >
            {t('chat:gif.browseTab')}
          </button>
          <button
            type="button"
            onClick={() => setTab('favorites')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              tab === 'favorites'
                ? 'bg-accent-amber/20 text-accent-amber border border-accent-amber/40'
                : 'text-txt-secondary hover:text-txt-primary hover:bg-interactive-hover'
            }`}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
            </svg>
            <span>{t('chat:favorites.tab')}</span>
            {favoriteGifs.length > 0 && (
              <span className="text-[10px] opacity-80 tabular-nums">{favoriteGifs.length}</span>
            )}
          </button>
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('chat:gif.searchPlaceholder')}
          className="input-search w-full"
          // Auto-focus only on desktop. On mobile this would force the OS
          // keyboard up the moment the sheet opens, hiding most of the grid.
          autoFocus={!mobile}
        />
      </div>

      {/* Results grid */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto scrollbar-thin px-2 pb-1"
        onScroll={tab === 'browse' ? handleScroll : undefined}
      >
        {tab === 'browse' && loading ? (
          <div className="grid grid-cols-2 gap-1.5 p-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="bg-surface-elevated rounded-lg animate-pulse"
                style={{ height: 100 + Math.random() * 60 }}
              />
            ))}
          </div>
        ) : displayedGifs.length === 0 ? (
          <div className="flex items-center justify-center h-full text-txt-tertiary text-sm text-center px-4">
            {tab === 'favorites'
              ? t('chat:favorites.emptyGifs')
              : debouncedQuery.trim()
                ? t('chat:gif.noResults')
                : t('chat:gif.noTrending')}
          </div>
        ) : (
          <div className="columns-2 gap-1.5 p-1">
            {displayedGifs.map((gif) => {
              const isFav = favoriteGifs.some((g) => g.url === gif.url || g.id === gif.id);
              return (
                <div
                  key={gif.id}
                  className="group relative w-full mb-1.5 rounded-lg overflow-hidden hover:ring-2 hover:ring-accent-primary transition-all break-inside-avoid"
                >
                  <button
                    type="button"
                    onClick={() => onGifSelect(gif.url)}
                    className="block w-full"
                  >
                    <img
                      src={gif.previewUrl}
                      alt={gif.title}
                      className="w-full object-cover rounded-lg"
                      loading="lazy"
                      style={{
                        aspectRatio: gif.width && gif.height ? `${gif.width}/${gif.height}` : undefined,
                      }}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavoriteGif({
                        id: gif.id,
                        url: gif.url,
                        previewUrl: gif.previewUrl,
                        title: gif.title,
                        width: gif.width,
                        height: gif.height,
                      });
                    }}
                    aria-label={isFav ? t('chat:favorites.remove') : t('chat:favorites.add')}
                    title={isFav ? t('chat:favorites.remove') : t('chat:favorites.add')}
                    className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center backdrop-blur-sm transition-opacity ${
                      isFav
                        ? 'bg-black/75 text-accent-amber opacity-100'
                        : 'bg-black/60 text-white/80 hover:text-accent-amber opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill={isFav ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
                    </svg>
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {tab === 'browse' && loadingMore && (
          <div className="flex justify-center py-2">
            <div className="w-5 h-5 border-2 border-txt-tertiary border-t-transparent rounded-full animate-spin" />
          </div>
        )}
      </div>

      {/* Attribution */}
      <div className="px-3 py-1 text-[10px] text-txt-tertiary text-right shrink-0">
        {t('chat:gif.attribution')}
      </div>
    </div>
  );
}
