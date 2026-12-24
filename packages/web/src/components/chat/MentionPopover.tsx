import React, { useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../ui/Avatar';
import { useFloatingPosition } from '../../hooks/useFloatingPosition';
import { useCanonicalUserView } from '../../utils/userViewLookup';
import { spaceMemberName } from '../../utils/identity';
import { useUIStore } from '../../stores/uiStore';
import type { ChannelUser } from '../../utils/channelUser';

export type MentionCandidate =
  | { kind: 'user'; key: string; user: ChannelUser }
  | { kind: 'role'; key: string; roleId: string; name: string; color: string | null }
  | { kind: 'mass'; key: string; token: '@everyone' | '@here'; label: string; description: string };

function normalizeCandidate(item: MentionCandidate | ChannelUser): MentionCandidate {
  if ('kind' in item) return item;
  return { kind: 'user', key: `user:${item.userId}`, user: item };
}

function MentionMemberRow({
  candidate,
  isSelected,
  selectedRef,
  onSelect,
  mobile,
}: {
  candidate: Extract<MentionCandidate, { kind: 'user' }>;
  isSelected: boolean;
  selectedRef: React.RefObject<HTMLDivElement>;
  onSelect: (candidate: MentionCandidate) => void;
  mobile: boolean;
}) {
  const cu = candidate.user;
  const canonical = useCanonicalUserView(cu.user, cu.origin);
  const roleColor = cu.nameColor;
  const displayName = spaceMemberName(cu.member, canonical);
  const showUsername = canonical.username !== displayName;
  const rowSizing = mobile
    ? 'gap-3 px-3 py-2.5 min-h-[44px]'
    : 'gap-2.5 px-2 py-1.5';
  return (
    <div
      ref={isSelected ? selectedRef : undefined}
      onClick={() => onSelect(candidate)}
      className={`flex items-center mx-1 rounded cursor-pointer transition-colors ${rowSizing} ${
        isSelected ? 'bg-interactive-selected' : 'hover:bg-interactive-hover'
      }`}
    >
      <Avatar
        src={canonical.avatar}
        name={displayName}
        size={mobile ? 28 : 24}
        status={canonical.status}
        userId={canonical.homeUserId ?? canonical.id}
        user={canonical}
      />
      <div className="flex items-center min-w-0 flex-1">
        <span
          className={`${mobile ? 'text-[15px]' : 'text-[14px]'} font-medium shrink-0 max-w-full truncate`}
          style={roleColor ? { color: roleColor } : undefined}
        >
          {displayName}
        </span>
        {showUsername && (
          <span className="flex min-w-0 overflow-hidden">
            <span className={`text-[12px] text-txt-tertiary min-w-0 truncate ${mobile ? 'pl-3' : 'pl-2.5'}`}>
              @{canonical.username}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}

function MentionRoleRow({
  candidate,
  isSelected,
  selectedRef,
  onSelect,
  mobile,
}: {
  candidate: Extract<MentionCandidate, { kind: 'role' }>;
  isSelected: boolean;
  selectedRef: React.RefObject<HTMLDivElement>;
  onSelect: (candidate: MentionCandidate) => void;
  mobile: boolean;
}) {
  const { t } = useTranslation(['chat']);
  const rowSizing = mobile
    ? 'gap-3 px-3 py-2.5 min-h-[44px]'
    : 'gap-2.5 px-2 py-1.5';
  const color = candidate.color || '#b9bbbe';
  return (
    <div
      ref={isSelected ? selectedRef : undefined}
      onClick={() => onSelect(candidate)}
      className={`flex items-center mx-1 rounded cursor-pointer transition-colors ${rowSizing} ${
        isSelected ? 'bg-interactive-selected' : 'hover:bg-interactive-hover'
      }`}
    >
      <span
        className={`${mobile ? 'w-7 h-7 text-xs' : 'w-6 h-6 text-[11px]'} rounded-full flex items-center justify-center font-bold shrink-0 border`}
        style={{ backgroundColor: `${color}22`, borderColor: `${color}66`, color }}
        aria-hidden="true"
      >
        @
      </span>
      <div className="flex items-center justify-between gap-2 min-w-0 flex-1">
        <span
          className={`${mobile ? 'text-[15px]' : 'text-[14px]'} font-medium truncate`}
          style={{ color }}
        >
          @{candidate.name}
        </span>
        <span className="text-[11px] text-txt-tertiary shrink-0">
          {t('chat:mentions.roleTag')}
        </span>
      </div>
    </div>
  );
}

function MentionMassRow({
  candidate,
  isSelected,
  selectedRef,
  onSelect,
  mobile,
}: {
  candidate: Extract<MentionCandidate, { kind: 'mass' }>;
  isSelected: boolean;
  selectedRef: React.RefObject<HTMLDivElement>;
  onSelect: (candidate: MentionCandidate) => void;
  mobile: boolean;
}) {
  const rowSizing = mobile
    ? 'gap-3 px-3 py-2.5 min-h-[44px]'
    : 'gap-2.5 px-2 py-1.5';
  return (
    <div
      ref={isSelected ? selectedRef : undefined}
      onClick={() => onSelect(candidate)}
      className={`flex items-center mx-1 rounded cursor-pointer transition-colors ${rowSizing} ${
        isSelected ? 'bg-interactive-selected' : 'hover:bg-interactive-hover'
      }`}
    >
      <span
        className={`${mobile ? 'w-7 h-7 text-xs' : 'w-6 h-6 text-[11px]'} rounded-full bg-accent-amber/20 border border-accent-amber/40 text-accent-amber flex items-center justify-center font-bold shrink-0`}
        aria-hidden="true"
      >
        @
      </span>
      <div className="min-w-0 flex-1">
        <div className={`${mobile ? 'text-[15px]' : 'text-[14px]'} font-semibold text-txt-primary truncate`}>
          {candidate.label}
        </div>
        <div className="text-[11px] text-txt-tertiary truncate">
          {candidate.description}
        </div>
      </div>
    </div>
  );
}

interface MentionPopoverProps {
  candidates: (MentionCandidate | ChannelUser)[];
  selectedIndex: number;
  onSelect: (candidate: MentionCandidate) => void;
  anchorRef: React.RefObject<HTMLElement | null>;
}

interface ResolvedListProps {
  candidates: (MentionCandidate | ChannelUser)[];
  selectedIndex: number;
  selectedRef: React.RefObject<HTMLDivElement>;
  onSelect: (candidate: MentionCandidate) => void;
  mobile: boolean;
}

function CandidateList({
  candidates,
  selectedIndex,
  selectedRef,
  onSelect,
  mobile,
}: ResolvedListProps) {
  const { t } = useTranslation(['chat', 'common']);

  const indexed = candidates.map((raw, idx) => ({ c: normalizeCandidate(raw), idx }));
  const users = indexed.filter((x): x is { c: Extract<MentionCandidate, { kind: 'user' }>; idx: number } => x.c.kind === 'user');
  const roles = indexed.filter((x): x is { c: Extract<MentionCandidate, { kind: 'role' }>; idx: number } => x.c.kind === 'role');
  const masses = indexed.filter((x): x is { c: Extract<MentionCandidate, { kind: 'mass' }>; idx: number } => x.c.kind === 'mass');

  return (
    <div className="py-1">
      {users.length > 0 && (
        <>
          <div className="px-2 py-1 text-[11px] font-bold text-txt-tertiary uppercase tracking-wider">
            {t('common:labels.members')}
          </div>
          {users.map(({ c, idx }) => (
            <MentionMemberRow
              key={c.key}
              candidate={c}
              isSelected={idx === selectedIndex}
              selectedRef={selectedRef}
              onSelect={onSelect}
              mobile={mobile}
            />
          ))}
        </>
      )}
      {roles.length > 0 && (
        <>
          <div className={`px-2 py-1 text-[11px] font-bold text-txt-tertiary uppercase tracking-wider ${users.length > 0 ? 'mt-1 border-t border-border-soft pt-1.5' : ''}`}>
            {t('chat:mentions.rolesHeader')}
          </div>
          {roles.map(({ c, idx }) => (
            <MentionRoleRow
              key={c.key}
              candidate={c}
              isSelected={idx === selectedIndex}
              selectedRef={selectedRef}
              onSelect={onSelect}
              mobile={mobile}
            />
          ))}
        </>
      )}
      {masses.length > 0 && (
        <>
          <div className={`px-2 py-1 text-[11px] font-bold text-txt-tertiary uppercase tracking-wider ${(users.length > 0 || roles.length > 0) ? 'mt-1 border-t border-border-soft pt-1.5' : ''}`}>
            {t('chat:mentions.massHeader')}
          </div>
          {masses.map(({ c, idx }) => (
            <MentionMassRow
              key={c.key}
              candidate={c}
              isSelected={idx === selectedIndex}
              selectedRef={selectedRef}
              onSelect={onSelect}
              mobile={mobile}
            />
          ))}
        </>
      )}
    </div>
  );
}

function DesktopMention({
  candidates,
  selectedIndex,
  onSelect,
  anchorRef,
}: MentionPopoverProps) {
  const selectedRef = useRef<HTMLDivElement>(null);
  const floatingRef = useRef<HTMLDivElement>(null);

  const { style } = useFloatingPosition(anchorRef, floatingRef, {
    placement: 'top',
    align: 'start',
    offset: 4,
    enabled: candidates.length > 0,
    followAnchor: true,
  });

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  return createPortal(
    <div ref={floatingRef} style={style} className="w-[300px]">
      <div className="glass rounded-lg overflow-hidden max-h-[340px] overflow-y-auto scrollbar-thin">
        <CandidateList
          candidates={candidates}
          selectedIndex={selectedIndex}
          selectedRef={selectedRef}
          onSelect={onSelect}
          mobile={false}
        />
      </div>
    </div>,
    document.body,
  );
}

function MobileMention({
  candidates,
  selectedIndex,
  onSelect,
}: MentionPopoverProps) {
  const selectedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[300] bg-black/30 pointer-events-none" />
      <div
        className="fixed left-0 right-0 z-[301] rounded-t-2xl glass-modal animate-slide-up-sheet flex flex-col"
        style={{
          bottom: 'var(--keyboard-inset)',
          paddingBottom: 'var(--safe-bottom)',
          maxHeight: 'min(calc(50*var(--app-dvh)), calc(50*var(--app-vh)))',
        }}
      >
        <div className="w-10 h-1 bg-txt-tertiary/30 rounded-full mx-auto mt-2 mb-1 shrink-0" />
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
          <CandidateList
            candidates={candidates}
            selectedIndex={selectedIndex}
            selectedRef={selectedRef}
            onSelect={onSelect}
            mobile={true}
          />
        </div>
      </div>
    </>,
    document.body,
  );
}

export function MentionPopover({ candidates, selectedIndex, onSelect, anchorRef }: MentionPopoverProps) {
  const isMobile = useUIStore((s) => s.isMobile);

  if (candidates.length === 0) return null;

  if (isMobile) {
    return (
      <MobileMention
        candidates={candidates}
        selectedIndex={selectedIndex}
        onSelect={onSelect}
        anchorRef={anchorRef}
      />
    );
  }

  return (
    <DesktopMention
      candidates={candidates}
      selectedIndex={selectedIndex}
      onSelect={onSelect}
      anchorRef={anchorRef}
    />
  );
}
