import { useNavigate, useParams } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { useAuth } from '../state/auth';
import { useConns, usePeerProfile } from '../state/data';
import { Avatar, Empty, Skeleton, Verified, fmtDate, fmtTime } from '../components/ui';
import ChatPane from '../components/chat/ChatPane';
import { isUnread, useMyReadTimes } from './unread';
import type { Connection } from '../lib/types';

function Thread({ c, me, active, unread }: { c: Connection; me: string; active: boolean; unread: boolean }) {
  const nav = useNavigate();
  const other = c.memberIds.find(x => x !== me)!;
  const { profile: p, denied, loading } = usePeerProfile(other);
  const live = c.status === 'active' && c.expiresAt.toMillis() > Date.now();
  const last = c.lastMessage?.at?.toMillis?.();
  return (
    <button className={`thread ${active ? 'active' : ''}`} onClick={() => nav(`/messages/${c.id}`)}>
      {loading ? <Skeleton w={48} h={48} r="50%" /> : <Avatar uid={other} name={p?.username ?? '?'} has={p?.hasPhoto} version={p?.photoVersion} size={48} />}
      <div className="grow">
        <div className="row" style={{ gap: 6, justifyContent: 'space-between' }}>
          <span className="row truncate" style={{ gap: 5, fontWeight: unread ? 700 : 600 }}><span className="truncate">{denied ? 'Unavailable' : p?.username ?? '…'}</span>{p?.verified && <Verified size={14} />}</span>
          <span className="mute" style={{ fontSize: 11.5 }}>{live ? <span style={{ color: 'var(--ember)' }}>LIVE</span> : last ? (new Date(last).toDateString() === new Date().toDateString() ? fmtTime(last) : fmtDate(last, { day: 'numeric', month: 'short' })) : ''}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className="truncate grow" style={{ fontSize: 13.5, color: unread ? 'var(--paper)' : 'var(--mute)' }}>{c.purged ? 'Conversation deleted' : c.lastMessage ? `${c.lastMessage.senderId === me ? 'You: ' : ''}${c.lastMessage.preview}` : live ? 'Say hello' : 'No messages'}</span>
          {unread && <span className="unread-dot" aria-label="Unread" />}
        </div>
      </div>
    </button>
  );
}

export default function MessagesPage() {
  const { cid } = useParams();
  const { user } = useAuth(); const nav = useNavigate();
  const conns = useConns();
  const reads = useMyReadTimes(conns, user!.uid);
  const sel = conns?.find(c => c.id === cid);
  const pick = cid ? 'chat' : 'list';
  return (
    <div className="msgs">
      <aside className={`thread-list ${pick === 'chat' ? 'hide-m' : ''}`}>
        <div style={{ padding: '4px 12px 18px' }}><div className="eyebrow">Inbox</div><h1 className="serif" style={{ fontSize: 40, margin: '8px 0 0', lineHeight: 1 }}>Messages</h1></div>
        {conns === null && <div className="stack" style={{ padding: 12 }}>{[0, 1, 2].map(i => <Skeleton key={i} h={56} />)}</div>}
        {conns && conns.length === 0 && <Empty icon={<MessageCircle size={28} />} title="Nothing yet">Your conversations will appear here once you're matched.</Empty>}
        {conns?.map(c => <Thread key={c.id} c={c} me={user!.uid} active={c.id === cid} unread={isUnread(c, user!.uid, reads) && c.id !== cid} />)}
      </aside>
      <div style={{ minWidth: 0, height: '100%' }} className={pick === 'list' ? 'hide-m-wrap' : ''}>
        {sel ? <ChatPane key={sel.id} conn={sel} onBack={() => nav('/messages')} /> : (
          <div className={`chat ${pick === 'list' ? 'hide-m' : ''}`}><Empty icon={<MessageCircle size={32} />} title={cid && conns ? 'Conversation not found' : 'Pick a conversation'}>{cid && conns ? 'It may have been deleted after its retention period.' : 'Your live connection and recent ones are on the left.'}</Empty></div>
        )}
      </div>
    </div>
  );
}
