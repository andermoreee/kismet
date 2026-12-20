import type { Bytes, Timestamp } from 'firebase/firestore';
export interface Profile {
  username: string; bio: string; country: string; interests: string[]; createdAt: Timestamp | null;
  verified: boolean; hasPhoto: boolean; photoVersion: number;
  // joined in from other docs by the client
  score: number | null; ratingsCount: number; provisional: boolean; matchable: boolean;
}
export interface Moderation {
  status: 'active' | 'suspended' | 'banned'; type?: 'temporary' | 'permanent'; reason?: string; actionAt?: Timestamp;
  until?: Timestamp | null; kickedAt?: Timestamp | null; kickReason?: string | null; appealContact?: string;
}
export interface Connection {
  id: string; memberIds: string[]; status: 'active' | 'blocked' | 'closed'; startedAt: Timestamp; expiresAt: Timestamp; closedReason?: string;
  // joined in by the client for recent connections
  ratedBy: Record<string, boolean>; msgCounts: Record<string, number>;
  lastMessage: { at: Timestamp; senderId: string; preview: string } | null; purged?: boolean;
}
export interface Message {
  id: string; senderId: string; type: 'text' | 'image' | 'voice'; text?: string; bytes?: Bytes; mime?: string; createdAt: Timestamp | null;
  width?: number; height?: number; durationMs?: number; waveform?: number[];
}
export interface Warning { id: string; uid: string; category: string; severity: 'low' | 'medium' | 'high'; explanation: string; issuedBy: string; createdAt: Timestamp; acknowledgedAt: Timestamp | null }
export interface PoolDoc { country: string; beat: Timestamp; busyUntil: Timestamp; matchable: boolean; connectionId?: string }
