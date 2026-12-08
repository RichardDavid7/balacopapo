import crypto from 'node:crypto';
import type { MusicLoopMode, MusicTrack } from '@backspace/shared';

/**
 * Espelho local da fila do servidor. O servidor é quem aplica comandos de usuário
 * (play/skip/stop...) e nos entrega via polling; aqui reproduzimos a mesma lógica
 * para que o bot avance sozinho quando uma faixa termina.
 */
const MAX_HISTORY_LENGTH = 50;

export class TrackQueue {
  current: MusicTrack | null = null;
  queue: MusicTrack[] = [];
  history: MusicTrack[] = [];
  loopMode: MusicLoopMode = 'off';

  private recordHistory(track: MusicTrack | null): void {
    if (!track) return;
    if (this.history[0]?.id === track.id) {
      this.history[0] = { ...track, playedAt: this.history[0].playedAt ?? Date.now() };
      return;
    }
    this.history.unshift({ ...track, playedAt: Date.now() });
    if (this.history.length > MAX_HISTORY_LENGTH) {
      this.history.length = MAX_HISTORY_LENGTH;
    }
  }

  /** Retorna true se a faixa começou a tocar imediatamente. */
  add(track: MusicTrack, playNext = false): boolean {
    if (this.current?.id === track.id || this.queue.some((t) => t.id === track.id)) return false;
    if (!this.current) {
      this.current = track;
      return true;
    }
    if (playNext) {
      this.queue.unshift(track);
    } else {
      this.queue.push(track);
    }
    return false;
  }

  /** Avança para a próxima faixa. `preferredId` vem do servidor (`nextTrackId`). */
  advance(preferredId?: string): MusicTrack | null {
    const previous = this.current;
    this.recordHistory(previous);
    if (this.loopMode === 'queue' && previous) this.queue.push(previous);

    let next: MusicTrack | null = null;
    if (preferredId) {
      const idx = this.queue.findIndex((t) => t.id === preferredId);
      if (idx >= 0) next = this.queue.splice(idx, 1)[0] ?? null;
    }
    next ??= this.queue.shift() ?? null;
    this.current = next;
    return next;
  }

  /** Chamado quando a faixa atual termina naturalmente. */
  onTrackEnded(): MusicTrack | null {
    if (this.loopMode === 'track' && this.current) return this.current;
    return this.advance();
  }

  remove(trackId: string): void {
    this.queue = this.queue.filter((t) => t.id !== trackId);
  }

  move(trackId: string, toIndex: number): void {
    const fromIdx = this.queue.findIndex((t) => t.id === trackId);
    if (fromIdx < 0 || !Number.isInteger(toIndex)) return;
    const clamped = Math.max(0, Math.min(this.queue.length - 1, toIndex));
    if (fromIdx === clamped) return;
    const [item] = this.queue.splice(fromIdx, 1);
    if (item) this.queue.splice(clamped, 0, item);
  }

  /** Move a faixa para o topo da fila (próxima a tocar). Retorna true se o índice 0 mudou. */
  moveToFront(trackId: string): boolean {
    const idx = this.queue.findIndex((t) => t.id === trackId);
    if (idx <= 0) return false;
    const [item] = this.queue.splice(idx, 1);
    if (!item) return false;
    this.queue.unshift(item);
    return true;
  }

  /** Reordena a fila segundo `orderIds`, preservando faixas restantes ao final. */
  reorder(orderIds: string[]): void {
    if (this.queue.length <= 1 || orderIds.length === 0) return;
    const byId = new Map(this.queue.map((t) => [t.id, t]));
    const next: MusicTrack[] = [];
    for (const id of orderIds) {
      const track = byId.get(id);
      if (track) {
        next.push(track);
        byId.delete(id);
      }
    }
    for (const remaining of byId.values()) {
      next.push(remaining);
    }
    this.queue = next;
  }

  /** Embaralha a fila in-place usando Fisher-Yates com CSPRNG (`crypto.randomInt`). */
  shuffle(): void {
    for (let i = this.queue.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      const a = this.queue[i];
      const b = this.queue[j];
      if (a && b) {
        this.queue[i] = b;
        this.queue[j] = a;
      }
    }
  }

  clear(): void {
    this.queue = [];
  }

  clearHistory(): void {
    this.history = [];
  }

  stop(): void {
    this.recordHistory(this.current);
    this.current = null;
    this.queue = [];
  }
}
