export type OverlayCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface OverlaySpeakerItem {
  id: string;
  name: string;
  avatarColor?: string;
  muted?: boolean;
  deafened?: boolean;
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
  showJoinLeave?: boolean;
  showStreamJoinLeave?: boolean;
  showMoved?: boolean;
  displayId: string | null;
  corner: OverlayCorner;
  opacity: number;
}
