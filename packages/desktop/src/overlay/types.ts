export type OverlayCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type OverlayStyleVariant = 'pill' | 'solid' | 'minimal';

export interface OverlaySpeakerItem {
  id: string;
  name: string;
  avatarColor?: string;
  muted?: boolean;
  deafened?: boolean;
}

export interface OverlaySoundboardItem {
  id: string;
  soundId: string;
  name: string;
  emoji: string;
  senderName: string;
}

export interface OverlayDisplayInfo {
  id: string;
  label: string;
  isPrimary: boolean;
}

export type OverlayEvent =
  | {
      kind: 'pointer_ping';
      x: number;
      y: number;
      senderName: string;
      color: string;
    }
  | {
      kind: 'pointer_clear';
    }
  | {
      kind: 'speaking_update';
      speakers: OverlaySpeakerItem[];
    }
  | {
      kind: 'soundboard_update';
      clips: OverlaySoundboardItem[];
    }
  | {
      kind: 'remote_control_status';
      label: string | null;
    }
  | {
      kind: 'toast';
      title: string;
      subtitle?: string;
      icon?: string;
      tone?: 'info' | 'join' | 'leave';
      category?: 'join_leave' | 'stream_join_leave' | 'moved' | 'general';
    };

export interface OverlayConfig {
  enabled: boolean;
  compactMode?: boolean;
  showSpeakers?: boolean;
  showSoundboard?: boolean;
  showJoinLeave?: boolean;
  showStreamJoinLeave?: boolean;
  showMoved?: boolean;
  displayId: string | null;
  corner: OverlayCorner;
  opacity: number;
  styleVariant?: OverlayStyleVariant;
  scale?: number;
  alertDurationMs?: number;
}
