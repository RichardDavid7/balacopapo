import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../../stores/authStore';
import { useActivityStore } from '../../../stores/activityStore';
import { useManualPresenceStore } from '../../../stores/manualPresenceStore';
import { api } from '../../../api/client';
import { Toggle } from '../../ui/Toggle';

interface RunningProgramOption {
  process: string;
  label?: string;
}

export function PrivacyPanel() {
  const { t } = useTranslation(['settings', 'common']);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const showActivity = useActivityStore((s) => s.showActivity);
  const showActivityDetails = useActivityStore((s) => s.showActivityDetails);

  const detectedActivities = useManualPresenceStore((s) => s.detectedActivities);
  const gameOrder = useManualPresenceStore((s) => s.gameOrder);
  const hiddenGameNames = useManualPresenceStore((s) => s.hiddenGameNames);
  const gameAliases = useManualPresenceStore((s) => s.gameAliases);
  const manualBindings = useManualPresenceStore((s) => s.manualBindings);
  const hideGame = useManualPresenceStore((s) => s.hideGame);
  const unhideGame = useManualPresenceStore((s) => s.unhideGame);
  const moveGame = useManualPresenceStore((s) => s.moveGame);
  const setGameAlias = useManualPresenceStore((s) => s.setGameAlias);
  const addManualBinding = useManualPresenceStore((s) => s.addManualBinding);
  const updateManualBinding = useManualPresenceStore((s) => s.updateManualBinding);
  const removeManualBinding = useManualPresenceStore((s) => s.removeManualBinding);

  const [discoverable, setDiscoverable] = useState(user?.discoverable !== false);
  const [saving, setSaving] = useState(false);

  const isDesktop = typeof window !== 'undefined' && Boolean(window.backspace?.listRunningPrograms);
  const [runningPrograms, setRunningPrograms] = useState<RunningProgramOption[]>([]);
  const [unknownWine, setUnknownWine] = useState<RunningProgramOption[]>([]);
  const [selectedProcess, setSelectedProcess] = useState('');
  const [newGameName, setNewGameName] = useState('');
  const [bindingDrafts, setBindingDrafts] = useState<Record<string, string>>({});
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setDiscoverable(user?.discoverable !== false);
  }, [user?.discoverable]);

  const refreshPrograms = useCallback(() => {
    if (!isDesktop) return;
    window.backspace?.listRunningPrograms?.()
      .then((list) => { if (Array.isArray(list)) setRunningPrograms(list); })
      .catch(() => {});
    window.backspace?.getUnknownWinePrograms?.()
      .then((list) => { if (Array.isArray(list)) setUnknownWine(list); })
      .catch(() => {});
  }, [isDesktop]);

  useEffect(() => {
    if (!isDesktop) return;
    refreshPrograms();
    const id = setInterval(refreshPrograms, 10_000);
    return () => clearInterval(id);
  }, [isDesktop, refreshPrograms]);

  const handleToggle = async (enabled: boolean) => {
    setDiscoverable(enabled);
    setSaving(true);
    try {
      const updated = await api.users.update({ discoverable: enabled });
      setUser(updated);
    } catch {
      setDiscoverable(!enabled);
    } finally {
      setSaving(false);
    }
  };

  const runningNameSet = new Set(detectedActivities.map((a) => a.name.trim().toLowerCase()));
  const hiddenSet = new Set(hiddenGameNames.map((g) => g.trim().toLowerCase()));

  // Build unified ordered list of games (running + known + manually created)
  const yourGames: string[] = [];
  const seenLower = new Set<string>();
  const pushUnique = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (seenLower.has(lower)) return;
    seenLower.add(lower);
    yourGames.push(clean);
  };
  for (const g of gameOrder) pushUnique(g);
  for (const a of detectedActivities) pushUnique(a.name);
  for (const b of manualBindings) pushUnique(b.name);

  const handleAddManual = () => {
    if (!selectedProcess.trim()) return;
    const fallbackLabel = runningPrograms.find((p) => p.process === selectedProcess)?.label
      || selectedProcess.replace(/\.exe$/i, '');
    const finalName = newGameName.trim() || fallbackLabel;
    addManualBinding({ name: finalName, process: selectedProcess });
    setSelectedProcess('');
    setNewGameName('');
  };

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold text-txt-primary mb-6">{t('settings:privacy.title')}</h2>

      {/* Discovery */}
      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">
          {t('settings:privacy.discovery.sectionTitle')}
        </div>
        <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5">
          <div className="flex items-center justify-between py-1">
            <div className="flex-1 mr-4">
              <div className="text-sm text-txt-primary">{t('settings:privacy.discovery.label')}</div>
              <div className="text-xs text-txt-tertiary mt-0.5">
                {t('settings:privacy.discovery.description')}
              </div>
            </div>
            <Toggle enabled={discoverable} onChange={handleToggle} />
          </div>
          {saving && (
            <div className="text-xs text-txt-tertiary mt-2">{t('common:states.saving')}</div>
          )}
        </div>
      </div>

      {/* Activity Status & Games Manager (PR #482 style) */}
      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">
          {t('settings:privacy.activity.sectionTitle')}
        </div>
        <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-4 space-y-5">
          <div className="flex items-center justify-between py-0.5">
            <div className="flex-1 mr-4">
              <div className="text-sm text-txt-primary">{t('settings:privacy.activity.label')}</div>
              <div className="text-xs text-txt-tertiary mt-0.5">
                {t('settings:privacy.activity.description')}
              </div>
            </div>
            <Toggle
              enabled={showActivity}
              onChange={async (enabled) => {
                try {
                  await api.users.update({ showActivity: enabled });
                  useActivityStore.getState().setShowActivity(enabled);
                } catch (err) {
                  console.error('Failed to update activity visibility:', err);
                }
              }}
            />
          </div>

          {showActivity && (
            <>
              {/* Extra match & activity details visibility */}
              <div className="flex items-center justify-between pt-4 border-t border-white/[0.06]">
                <div className="flex-1 mr-4">
                  <div className="text-sm text-txt-primary">{t('settings:privacy.activity.showDetailsLabel')}</div>
                  <div className="text-xs text-txt-tertiary mt-0.5">
                    {t('settings:privacy.activity.showDetailsDescription')}
                  </div>
                </div>
                <Toggle
                  enabled={showActivityDetails}
                  onChange={async (enabled) => {
                    const prev = showActivityDetails;
                    useActivityStore.getState().setShowActivityDetails(enabled);
                    try {
                      const updated = await api.users.update({ showActivityDetails: enabled });
                      setUser(updated);
                    } catch (err) {
                      useActivityStore.getState().setShowActivityDetails(prev);
                      console.error('Failed to update activity details visibility:', err);
                    }
                  }}
                />
              </div>

              {/* Your games — priority order + running dot + hide/show */}
              {yourGames.length > 0 && (
                <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
                  <div>
                    <div className="text-sm font-semibold text-txt-primary">
                      {t('settings:privacy.games.yourGamesTitle')}
                    </div>
                    <div className="text-xs text-txt-tertiary mt-0.5">
                      {t('settings:privacy.games.yourGamesHint')}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {yourGames.map((name, idx) => {
                      const lower = name.toLowerCase();
                      const isRunning = runningNameSet.has(lower);
                      const isHidden = hiddenSet.has(lower);
                      const displayLabel = gameAliases[lower] || name;
                      return (
                        <div
                          key={lower}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-white/[0.025] border border-white/[0.04]"
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                isRunning ? 'bg-accent-mint' : 'bg-txt-tertiary/40'
                              }`}
                              aria-hidden="true"
                            />
                            <span className={`text-sm truncate ${isHidden ? 'text-txt-tertiary line-through' : 'text-txt-primary'}`}>
                              {displayLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveGame(name, -1)}
                              title={t('settings:privacy.games.moveUp')}
                              aria-label={t('settings:privacy.games.moveUp')}
                              className="w-6 h-6 rounded flex items-center justify-center text-xs text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.08] disabled:opacity-25"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              disabled={idx === yourGames.length - 1}
                              onClick={() => moveGame(name, 1)}
                              title={t('settings:privacy.games.moveDown')}
                              aria-label={t('settings:privacy.games.moveDown')}
                              className="w-6 h-6 rounded flex items-center justify-center text-xs text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.08] disabled:opacity-25"
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              onClick={() => (isHidden ? unhideGame(name) : hideGame(name))}
                              className="ml-2 px-2 py-1 rounded text-xs text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.06] transition-colors"
                            >
                              {isHidden ? t('settings:privacy.games.show') : t('settings:privacy.games.hide')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Created manually — pick a running program + custom game name (Desktop) */}
              {isDesktop && (
                <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
                  <div>
                    <div className="text-sm font-semibold text-txt-primary">
                      {t('settings:privacy.games.manualTitle')}
                    </div>
                    <div className="text-xs text-txt-tertiary mt-0.5">
                      {t('settings:privacy.games.manualHint')}
                    </div>
                  </div>

                  <div className="flex flex-col desktop:flex-row items-stretch desktop:items-center gap-2">
                    <select
                      value={selectedProcess}
                      onFocus={refreshPrograms}
                      onChange={(e) => {
                        const proc = e.target.value;
                        setSelectedProcess(proc);
                        if (!newGameName.trim() && proc) {
                          const found = runningPrograms.find((p) => p.process === proc);
                          setNewGameName(found?.label || proc.replace(/\.exe$/i, ''));
                        }
                      }}
                      className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-surface-base border border-border-soft text-xs text-txt-primary focus:outline-none focus:border-accent-primary"
                    >
                      <option value="">{t('settings:privacy.games.pickProgram')}</option>
                      {runningPrograms.map((p) => (
                        <option key={p.process} value={p.process}>
                          {p.label ? `${p.label} (${p.process})` : p.process}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={newGameName}
                      onChange={(e) => setNewGameName(e.target.value)}
                      placeholder={t('settings:privacy.games.gameNamePlaceholder')}
                      maxLength={80}
                      className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-surface-base border border-border-soft text-xs text-txt-primary placeholder:text-txt-tertiary focus:outline-none focus:border-accent-primary"
                    />
                    <button
                      type="button"
                      disabled={!selectedProcess}
                      onClick={handleAddManual}
                      className="px-3.5 py-2 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0"
                    >
                      {t('settings:privacy.games.add')}
                    </button>
                  </div>

                  <div className="text-[11px] text-txt-tertiary">
                    {t('settings:privacy.games.startFirstHint')}
                  </div>

                  {manualBindings.length > 0 && (
                    <div className="space-y-2 pt-1">
                      {manualBindings.map((b) => {
                        const draft = bindingDrafts[b.process] ?? b.name;
                        const dirty = draft.trim() !== '' && draft.trim() !== b.name;
                        const isRunning = runningNameSet.has(b.name.trim().toLowerCase());
                        return (
                          <div key={b.process} className="space-y-1">
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={draft}
                                onChange={(e) => setBindingDrafts((prev) => ({ ...prev, [b.process]: e.target.value }))}
                                maxLength={80}
                                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-base border border-border-soft text-xs text-txt-primary focus:outline-none focus:border-accent-primary"
                              />
                              <button
                                type="button"
                                disabled={!dirty}
                                onClick={() => updateManualBinding(b.process, draft)}
                                className="px-3 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0"
                              >
                                {t('common:actions.save')}
                              </button>
                              <button
                                type="button"
                                onClick={() => removeManualBinding(b.process)}
                                className="px-2 py-1.5 rounded text-xs text-txt-tertiary hover:text-txt-danger transition-colors shrink-0"
                              >
                                {t('settings:privacy.games.remove')}
                              </button>
                            </div>
                            <div className="text-[11px] text-txt-tertiary px-0.5">
                              {isRunning
                                ? t('settings:privacy.games.runningProcess', { process: b.process })
                                : t('settings:privacy.games.waitingForProcess', { process: b.process })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Unrecognized Wine programs (Linux) */}
              {isDesktop && unknownWine.length > 0 && (
                <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
                  <div>
                    <div className="text-sm font-semibold text-txt-primary">
                      {t('settings:privacy.games.wineTitle')}
                    </div>
                    <div className="text-xs text-txt-tertiary mt-0.5">
                      {t('settings:privacy.games.wineHint')}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {unknownWine.map((prog) => (
                      <div key={prog.process} className="flex items-center justify-between gap-2">
                        <span className="text-xs text-txt-primary truncate">{prog.label || prog.process}</span>
                        <button
                          type="button"
                          onClick={() => addManualBinding({ name: prog.label || prog.process.replace(/\.exe$/i, ''), process: prog.process })}
                          className="px-3 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors shrink-0"
                        >
                          {t('settings:privacy.games.addToMyGames')}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Detected right now — rename display name */}
              {detectedActivities.length > 0 && (
                <div className="pt-4 border-t border-white/[0.06] space-y-2.5">
                  <div>
                    <div className="text-sm font-semibold text-txt-primary">
                      {t('settings:privacy.games.detectedNowTitle')}
                    </div>
                    <div className="text-xs text-txt-tertiary mt-0.5">
                      {t('settings:privacy.games.detectedNowHint')}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {detectedActivities.map((act) => {
                      const key = act.name.trim().toLowerCase();
                      const draft = aliasDrafts[key] ?? gameAliases[key] ?? '';
                      return (
                        <div key={key} className="flex items-center gap-2">
                          <span className="text-xs text-txt-primary w-28 truncate shrink-0">{act.name}</span>
                          <input
                            type="text"
                            value={draft}
                            onChange={(e) => setAliasDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                            placeholder={t('settings:privacy.games.showAsPlaceholder')}
                            maxLength={80}
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-base border border-border-soft text-xs text-txt-primary placeholder:text-txt-tertiary focus:outline-none focus:border-accent-primary"
                          />
                          <button
                            type="button"
                            onClick={() => setGameAlias(act.name, draft)}
                            className="px-3 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors shrink-0"
                          >
                            {t('settings:privacy.games.setAlias')}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
