import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  GAME_MAX_PLAYERS,
  getRequiredActivityVotes,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import type { ActivityGameId } from '../../../utils/activityProtocol';
import { TicTacToeGame } from './TicTacToeGame';
import { BattleshipGame } from './BattleshipGame';
import { CheckersGame } from './CheckersGame';
import { ChessGame } from './ChessGame';
import { DominoGame } from './DominoGame';
import { UnoGame } from './UnoGame';
import { BlackjackGame } from './BlackjackGame';
import { GarticGame } from './GarticGame';
import { GarticPhoneGame } from './GarticPhoneGame';
import { WhiteboardGame } from './WhiteboardGame';
import { TetrisGame } from './TetrisGame';
import { SnakeGame } from './SnakeGame';
import { Plane1943Game } from './Plane1943Game';
import { Tank1990Game } from './Tank1990Game';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

interface GameMeta {
  id: ActivityGameId;
  category: 'multiplayer' | 'arcade';
  onlineMode: '1v1' | 'coop' | 'arena';
  /** Games like Casino 21 & Whiteboard work identically solo or with friends in the same room */
  unifiedTable?: boolean;
  /** Optional custom i18n key for unifiedTable open button */
  unifiedOpenKey?: 'voice:activities.openWhiteboard' | 'voice:activities.openCasinoTable';
  icon: string;
}

const GAMES: readonly GameMeta[] = [
  { id: 'whiteboard', category: 'multiplayer', onlineMode: 'coop', unifiedTable: true, unifiedOpenKey: 'voice:activities.openWhiteboard', icon: '🖌️' },
  { id: 'blackjack', category: 'multiplayer', onlineMode: '1v1', unifiedTable: true, icon: '🃏' },
  { id: 'domino', category: 'multiplayer', onlineMode: '1v1', icon: '🁣' },
  { id: 'uno', category: 'multiplayer', onlineMode: '1v1', icon: '🎴' },
  { id: 'gartic', category: 'multiplayer', onlineMode: '1v1', icon: '🎨' },
  { id: 'garticphone', category: 'multiplayer', onlineMode: '1v1', icon: '📞' },
  { id: 'tictactoe', category: 'multiplayer', onlineMode: '1v1', icon: '⭕' },
  { id: 'battleship', category: 'multiplayer', onlineMode: '1v1', icon: '🚢' },
  { id: 'checkers', category: 'multiplayer', onlineMode: '1v1', icon: '🔴' },
  { id: 'chess', category: 'multiplayer', onlineMode: '1v1', icon: '♟️' },
  { id: 'tetris', category: 'arcade', onlineMode: '1v1', icon: '🧱' },
  { id: 'snake', category: 'arcade', onlineMode: 'arena', icon: '🐍' },
  { id: 'plane1943', category: 'arcade', onlineMode: 'coop', icon: '✈️' },
  { id: 'tank1990', category: 'arcade', onlineMode: 'coop', icon: '🛡️' },
] as const;

export function ActivitiesModal({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation(['voice', 'common']);
  const modalOpen = useActivityGameStore((s) => s.modalOpen);
  const fullscreen = useActivityGameStore((s) => s.fullscreen);
  const toggleFullscreen = useActivityGameStore((s) => s.toggleFullscreen);
  const lobbyView = useActivityGameStore((s) => s.lobbyView);
  const activeGameId = useActivityGameStore((s) => s.activeGameId);
  const session = useActivityGameStore((s) => s.session);
  const votes = useActivityGameStore((s) => s.votes);
  const castVote = useActivityGameStore((s) => s.castVote);
  const invites = useActivityGameStore((s) => s.invites);
  const queues = useActivityGameStore((s) => s.queues);
  const leaderboard = useActivityGameStore((s) => s.leaderboard);
  const monthlyLeaderboard = useActivityGameStore((s) => s.monthlyLeaderboard);
  const allTimeLeaderboard = useActivityGameStore((s) => s.allTimeLeaderboard);
  const leaderboardMonthKey = useActivityGameStore((s) => s.leaderboardMonthKey);
  const fetchPersistentLeaderboards = useActivityGameStore((s) => s.fetchPersistentLeaderboards);
  const setModalOpen = useActivityGameStore((s) => s.setModalOpen);
  const setLobbyView = useActivityGameStore((s) => s.setLobbyView);
  const openSoloGame = useActivityGameStore((s) => s.openSoloGame);
  const hostMultiplayerGame = useActivityGameStore((s) => s.hostMultiplayerGame);
  const joinInvite = useActivityGameStore((s) => s.joinInvite);
  const watchRoom = useActivityGameStore((s) => s.watchRoom);
  const joinQueue = useActivityGameStore((s) => s.joinQueue);
  const leaveQueue = useActivityGameStore((s) => s.leaveQueue);
  const leaveGame = useActivityGameStore((s) => s.leaveGame);

  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');
  const [lbTab, setLbTab] = useState<'monthly' | 'allTime' | 'call'>('monthly');

  useEffect(() => {
    if (!modalOpen) return;
    void fetchPersistentLeaderboards();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fetchPersistentLeaderboards, modalOpen, setModalOpen]);

  if (!modalOpen) return null;

  const inviteList = Object.values(invites).sort((a, b) => b.createdAt - a.createdAt);
  const activeMeta = activeGameId ? GAMES.find((g) => g.id === activeGameId) : null;
  const activeCallScores = activeGameId ? (leaderboard[activeGameId] ?? []) : [];
  const activeMonthlyScores = activeGameId ? (monthlyLeaderboard[activeGameId] ?? []) : [];
  const activeAllTimeScores = activeGameId ? (allTimeLeaderboard[activeGameId] ?? []) : [];
  const displayedScores =
    lbTab === 'monthly'
      ? activeMonthlyScores
      : lbTab === 'allTime'
        ? activeAllTimeScores
        : activeCallScores;

  const renderActiveGame = () => {
    switch (activeGameId) {
      case 'blackjack': return <BlackjackGame />;
      case 'domino': return <DominoGame />;
      case 'uno': return <UnoGame />;
      case 'gartic': return <GarticGame />;
      case 'garticphone': return <GarticPhoneGame />;
      case 'whiteboard': return <WhiteboardGame />;
      case 'tictactoe': return <TicTacToeGame />;
      case 'battleship': return <BattleshipGame />;
      case 'checkers': return <CheckersGame />;
      case 'chess': return <ChessGame />;
      case 'tetris': return <TetrisGame />;
      case 'snake': return <SnakeGame />;
      case 'plane1943': return <Plane1943Game />;
      case 'tank1990': return <Tank1990Game />;
      default: return null;
    }
  };

  const showingGame = Boolean(activeGameId && !lobbyView);

  const panelCard = (
    <div
      className={
        embedded
          ? 'w-full h-full flex-1 min-h-0 flex flex-col bg-surface-chat overflow-hidden'
          : `w-full flex flex-col rounded-2xl bg-surface-channel border border-border-hard shadow-2xl overflow-hidden transition-all ${
              fullscreen
                ? 'max-w-[97%] h-[95%]'
                : showingGame && activeGameId === 'whiteboard'
                  ? 'max-w-[96%] h-[94%]'
                  : showingGame && (activeGameId === 'gartic' || activeGameId === 'garticphone')
                    ? 'max-w-[95%] max-h-[95%]'
                    : showingGame
                      ? 'max-w-5xl max-h-[94%]'
                      : 'max-w-4xl max-h-[92%]'
            }`
      }
    >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-border-soft bg-surface-base/60 gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {showingGame && (
              <button
                type="button"
                onClick={() => setLobbyView(true)}
                className="px-2.5 py-1 rounded-md bg-surface-base hover:bg-interactive-hover text-xs font-medium text-txt-secondary hover:text-txt-primary transition-colors border border-white/[0.06]"
              >
                {t('voice:activities.backToLobby')}
              </button>
            )}
            <span className="text-lg" aria-hidden="true">
              {showingGame && activeMeta ? activeMeta.icon : '🎮'}
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-txt-primary truncate flex items-center gap-2">
                <span>
                  {showingGame && activeGameId
                    ? t(`voice:activities.games.${activeGameId}.name`)
                    : t('voice:activities.title')}
                </span>
                {showingGame && session?.role === 'spectator' && (
                  <span className="px-1.5 py-0.5 rounded bg-accent-sky/20 text-accent-sky text-[10px] font-bold">
                    {t('voice:activities.spectatingBadge')}
                  </span>
                )}
              </h2>
              {showingGame && session && session.role !== 'solo' && (
                <div className="text-[11px] text-txt-tertiary truncate">
                  {session.players.length > 1
                    ? `${session.players.map((p) => p.userName).join(' · ')} (${session.players.length}/${GAME_MAX_PLAYERS[session.gameId]})`
                    : t('voice:activities.waitingForOpponent')}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            {showingGame && activeGameId && activeGameId !== 'whiteboard' && session?.role !== 'spectator' && (() => {
              const isMulti = Boolean(session && session.role !== 'solo' && session.players.length > 1);
              const required = isMulti ? getRequiredActivityVotes(session!.players.length) : 1;
              const restartCount = votes.restart.length;
              const nextRoundCount = votes.next_round.length;
              const votedRestart = votes.restart.includes(userId);
              const votedNextRound = votes.next_round.includes(userId);
              return (
                <>
                  <button
                    type="button"
                    onClick={() => castVote('restart', userId)}
                    title={isMulti ? t('voice:activities.voteTooltip', { required, votes: restartCount }) : t('voice:activities.restart')}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                      restartCount > 0
                        ? votedRestart
                          ? 'bg-accent-primary/25 border-accent-primary/60 text-accent-primary'
                          : 'bg-accent-amber/20 border-accent-amber/60 text-accent-amber animate-pulse'
                        : 'bg-surface-base hover:bg-interactive-hover border-white/[0.08] text-txt-primary'
                    }`}
                  >
                    {t('voice:activities.restart')}
                    {isMulti && restartCount > 0 ? ` (${restartCount}/${required})` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => castVote('next_round', userId)}
                    title={isMulti ? t('voice:activities.voteTooltip', { required, votes: nextRoundCount }) : t('voice:activities.nextRound')}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                      nextRoundCount > 0
                        ? votedNextRound
                          ? 'bg-accent-primary/25 border-accent-primary/60 text-accent-primary'
                          : 'bg-accent-amber/20 border-accent-amber/60 text-accent-amber animate-pulse'
                        : 'bg-surface-base hover:bg-interactive-hover border-white/[0.08] text-txt-primary'
                    }`}
                  >
                    {t('voice:activities.nextRound')}
                    {isMulti && nextRoundCount > 0 ? ` (${nextRoundCount}/${required})` : ''}
                  </button>
                </>
              );
            })()}
            {activeGameId && (
              <button
                type="button"
                onClick={() => leaveGame(userId)}
                className="px-2.5 py-1 rounded-lg bg-accent-rose/15 hover:bg-accent-rose/25 border border-accent-rose/40 text-accent-rose text-xs font-semibold transition-colors"
              >
                {t('voice:activities.leaveGame')}
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? t('voice:remoteControl.immersiveExit') : t('voice:remoteControl.immersiveEnter')}
              title={fullscreen ? t('voice:remoteControl.immersiveExit') : t('voice:remoteControl.immersiveEnter')}
              className="p-1.5 rounded-lg text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover transition-colors"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                {fullscreen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                )}
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              aria-label={t('common:actions.close')}
              title={embedded ? t('voice:activities.backToCall') : t('common:actions.close')}
              className={
                embedded
                  ? 'px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-secondary hover:text-txt-primary transition-colors'
                  : 'p-1.5 rounded-lg text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover transition-colors'
              }
            >
              {embedded ? (
                t('voice:activities.backToCall')
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className={`flex-1 ${showingGame && activeGameId === 'whiteboard' ? 'overflow-hidden p-2.5 flex flex-col min-h-0' : 'overflow-y-auto p-5 space-y-5'}`}>
          {!showingGame ? (
            <>
              {/* Resume banner if user returned to lobby while a game is still running */}
              {activeGameId && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-accent-primary/15 border border-accent-primary/40">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-txt-primary truncate">
                      {t('voice:activities.ongoingMatchBanner', {
                        game: t(`voice:activities.games.${activeGameId}.name`),
                      })}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setLobbyView(false)}
                      className="px-3 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold"
                    >
                      {t('voice:activities.resumeGame')}
                    </button>
                    <button
                      type="button"
                      onClick={() => leaveGame(userId)}
                      className="px-3 py-1.5 rounded-lg bg-accent-rose/20 hover:bg-accent-rose/30 text-accent-rose text-xs font-semibold"
                    >
                      {t('voice:activities.leaveGame')}
                    </button>
                  </div>
                </div>
              )}

              {/* Active call rooms & tables (with Watch + Queue on in-progress matches!) */}
              {inviteList.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-status-online">
                    {t('voice:activities.activeRooms')}
                  </div>
                  <div className="grid grid-cols-1 desktop:grid-cols-2 gap-2">
                    {inviteList.map((inv, idx) => {
                      const maxP = GAME_MAX_PLAYERS[inv.gameId];
                      const isFull = inv.players.length >= maxP;
                      const q = queues[inv.gameId] ?? [];
                      const inQueue = q.some((p) => p.userId === userId);
                      return (
                        <div
                          key={inv.sessionId}
                          className={`flex items-center justify-between gap-3 p-3 rounded-xl border ${
                            isFull
                              ? 'bg-surface-base/70 border-white/[0.08]'
                              : 'bg-status-online/10 border-status-online/30'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-txt-primary truncate flex items-center gap-2">
                              <span>
                                {t(`voice:activities.games.${inv.gameId}.name`)} #{idx + 1}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums ${
                                  isFull
                                    ? 'bg-surface-channel text-txt-tertiary'
                                    : 'bg-surface-base/80 text-status-online'
                                }`}
                              >
                                {inv.players.length}/{maxP}
                              </span>
                            </div>
                            <div className="text-xs text-txt-secondary truncate">
                              {inv.players.map((p) => p.userName).join(' · ')}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-shrink-0">
                            {isFull ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => watchRoom(inv.sessionId)}
                                  className="px-2.5 py-1.5 rounded-lg bg-accent-sky/20 hover:bg-accent-sky/30 text-accent-sky text-xs font-semibold transition-colors"
                                >
                                  {t('voice:activities.watchMatch')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => (inQueue ? leaveQueue(inv.gameId, userId) : joinQueue(inv.gameId, userId, userName))}
                                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                                    inQueue
                                      ? 'bg-accent-amber/20 border-accent-amber text-accent-amber'
                                      : 'bg-surface-channel hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary border-white/[0.08]'
                                  }`}
                                >
                                  {inQueue
                                    ? t('voice:activities.inQueue', { n: q.length })
                                    : q.length > 0
                                      ? t('voice:activities.queueWaiting', { n: q.length })
                                      : t('voice:activities.queueButton')}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => watchRoom(inv.sessionId)}
                                  className="px-2.5 py-1.5 rounded-lg bg-surface-channel hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs font-medium border border-white/[0.06]"
                                >
                                  {t('voice:activities.watchMatch')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => joinInvite(inv.sessionId, userId, userName)}
                                  className="px-3 py-1.5 rounded-lg bg-status-online hover:opacity-90 text-zinc-950 text-xs font-semibold transition-opacity"
                                >
                                  {t('voice:activities.joinMatch')}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Multiplayer Rooms & 1v1 Tables */}
              <div className="space-y-2.5">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-txt-secondary">
                    {t('voice:activities.categories.multiplayer')}
                  </div>
                  <p className="text-xs text-txt-tertiary">
                    {t('voice:activities.categories.multiplayerDesc')}
                  </p>
                </div>
                <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3">
                  {GAMES.filter((g) => g.category === 'multiplayer').map((game) => {
                    const maxP = GAME_MAX_PLAYERS[game.id];
                    const hasActiveMatch = inviteList.some((inv) => inv.gameId === game.id);
                    const q = queues[game.id] ?? [];
                    const inQueue = q.some((p) => p.userId === userId);
                    return (
                      <div
                        key={game.id}
                        className="p-3.5 rounded-xl bg-surface-base/75 border border-white/[0.06] flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="text-2xl leading-none" aria-hidden="true">{game.icon}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-txt-primary truncate">
                                {t(`voice:activities.games.${game.id}.name`)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-surface-channel text-[10px] font-semibold text-txt-tertiary shrink-0">
                                {maxP > 2
                                  ? t('voice:activities.upToPlayers', { n: maxP })
                                  : t('voice:activities.badge1v1')}
                              </span>
                            </div>
                            <div className="text-xs text-txt-tertiary mt-0.5">
                              {t(`voice:activities.games.${game.id}.description`)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => hostMultiplayerGame(game.id, userId, userName)}
                            className="flex-1 px-2.5 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-medium transition-colors"
                          >
                            {game.unifiedTable
                              ? t(game.unifiedOpenKey ?? 'voice:activities.openCasinoTable', { n: maxP })
                              : maxP > 2
                                ? t('voice:activities.createRoom', { n: maxP })
                                : t('voice:activities.createTable1v1')}
                          </button>
                          {(hasActiveMatch || q.length > 0) && (
                            <button
                              type="button"
                              onClick={() => (inQueue ? leaveQueue(game.id, userId) : joinQueue(game.id, userId, userName))}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                inQueue
                                  ? 'bg-accent-amber/20 border-accent-amber text-accent-amber'
                                  : q.length > 0
                                    ? 'bg-status-online/15 border-status-online/40 text-status-online'
                                    : 'bg-surface-channel hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary border-white/[0.06]'
                              }`}
                            >
                              {inQueue
                                ? t('voice:activities.inQueue', { n: q.length })
                                : q.length > 0
                                  ? t('voice:activities.queueWaiting', { n: q.length })
                                  : t('voice:activities.queueButton')}
                            </button>
                          )}
                          {!game.unifiedTable && (
                            <button
                              type="button"
                              onClick={() => openSoloGame(game.id, userId, userName)}
                              className="px-2.5 py-1.5 rounded-lg bg-surface-channel hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs font-medium border border-white/[0.06] transition-colors"
                            >
                              {t('voice:activities.vsBot')}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Retro Arcade Games */}
              <div className="space-y-2.5">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-txt-secondary">
                    {t('voice:activities.categories.arcade')}
                  </div>
                  <p className="text-xs text-txt-tertiary">
                    {t('voice:activities.categories.arcadeDesc')}
                  </p>
                </div>
                <div className="grid grid-cols-1 desktop:grid-cols-2 gap-3">
                  {GAMES.filter((g) => g.category === 'arcade').map((game) => {
                    const top = allTimeLeaderboard[game.id]?.[0] ?? monthlyLeaderboard[game.id]?.[0] ?? leaderboard[game.id]?.[0];
                    return (
                      <div
                        key={game.id}
                        className="p-3.5 rounded-xl bg-surface-base/75 border border-white/[0.06] flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5">
                          <span className="text-2xl leading-none" aria-hidden="true">{game.icon}</span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-semibold text-txt-primary">
                                {t(`voice:activities.games.${game.id}.name`)}
                              </span>
                              {top && (
                                <span className="text-[11px] font-medium text-accent-amber tabular-nums truncate">
                                  {/* i18n-check: allow-literal trophy icon + score */}
                                  🏆 {top.score}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-txt-tertiary mt-0.5">
                              {t(`voice:activities.games.${game.id}.description`)}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => hostMultiplayerGame(game.id, userId, userName)}
                            className="flex-1 px-2.5 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors"
                          >
                            {game.onlineMode === 'coop'
                              ? t('voice:activities.playCoop')
                              : game.onlineMode === 'arena'
                                ? t('voice:activities.playArena')
                                : t('voice:activities.playBattle')}
                          </button>
                          <button
                            type="button"
                            onClick={() => openSoloGame(game.id, userId, userName)}
                            className="px-3 py-1.5 rounded-lg bg-surface-channel hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs font-medium border border-white/[0.06] transition-colors"
                          >
                            {t('voice:activities.playSolo')}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-4">
              {renderActiveGame()}

              {activeMeta?.category === 'arcade' && (
                <div className="w-full max-w-md rounded-xl bg-surface-base/75 border border-white/[0.08] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
                      {t('voice:activities.arcade.leaderboardTitle')}
                      {lbTab === 'monthly' && leaderboardMonthKey ? ` · ${leaderboardMonthKey}` : ''}
                    </div>
                    <div className="inline-flex rounded-lg bg-surface-channel p-0.5 border border-white/[0.06] text-[11px]">
                      {(['monthly', 'allTime', 'call'] as const).map((tab) => (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setLbTab(tab)}
                          className={`px-2 py-0.5 rounded-md font-semibold transition-colors ${
                            lbTab === tab
                              ? 'bg-accent-primary text-white'
                              : 'text-txt-tertiary hover:text-txt-primary'
                          }`}
                        >
                          {t(`voice:activities.arcade.tabs.${tab}`)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {displayedScores.length === 0 ? (
                    <div className="text-xs text-txt-tertiary text-center py-3">
                      {t('voice:activities.arcade.noScoresYet')}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {displayedScores.map((entry, idx) => (
                        <PlayerAvatarCard
                          key={`${lbTab}-${entry.userId}`}
                          userId={entry.userId}
                          name={entry.userName}
                          className="py-1.5 px-2.5"
                          roleBadge={
                            <span
                              className={`w-4 h-4 rounded-full text-[9px] font-black flex items-center justify-center ring-2 ring-surface-channel ${
                                idx === 0
                                  ? 'bg-amber-400 text-zinc-950'
                                  : idx === 1
                                    ? 'bg-zinc-300 text-zinc-950'
                                    : idx === 2
                                      ? 'bg-amber-700 text-white'
                                      : 'bg-surface-elevated text-txt-secondary'
                              }`}
                            >
                              {idx + 1}
                            </span>
                          }
                          trailing={<span className="text-xs font-bold text-accent-amber tabular-nums">{entry.score}</span>}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
  );

  if (embedded) return panelCard;

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 desktop:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setModalOpen(false);
      }}
    >
      {panelCard}
    </div>
  );
}
