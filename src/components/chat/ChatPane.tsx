import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, ArrowLeft, Ban, Check, CheckCheck, Clock, Flag, MoreVertical, RotateCw, Star, UserRound } from 'lucide-react';
import { blockUser, markRead, sendImage, sendText as sendTextMsg, sendVoice } from '../../lib/actions';
import { serverNow, fmtCountdown } from '../../lib/clock';
import { countryName, flag } from '../../lib/countries';
import { bytesUrl } from '../../lib/media';
import type { Connection, Message } from '../../lib/types';
import { useAuth } from '../../state/auth';
import { useMessages, useNow, usePeerProfile, useReads } from '../../state/data';
import { useToast } from '../../state/toast';
import { Avatar, Btn, Empty, Modal, Skeleton, Verified, fmtTime } from '../ui';
import ReportModal from '../ReportModal';
import Composer from './Composer';
import { VoicePlayer } from './Voice';
import type { Recorded } from './useRecorder';

interface Pending { tempId: string; kind: 'text' | 'image' | 'voice'; text?: string; previewUrl?: string; progress: number; status: 'sending' | 'failed'; error?: string; retry?: () => void; durationMs?: number; waveform?: number[] }

function ChatImage({ m, onOpen }: { m: Message; onOpen: (u: string) => void }) {
  const w = m.width, h = m.height; const ratio = w && h ? w / h : 1;
  const url = m.bytes ? bytesUrl(m.id, m.bytes, m.mime ?? 'image/webp') : '';
  if (!m.bytes) return <div className="bubble mute">Image unavailable</div>;
  return url ? <img className="media-img" src={url} alt="Shared" style={{ aspectRatio: ratio, width: Math.min(360, 360 * Math.max(0.6, ratio)) }} onClick={() => onOpen(url)} /> : <div className="skeleton" style={{ width: 240, height: 240 / ratio, borderRadius: 16 }} />;
}

export default function ChatPane({ conn, onBack }: { conn: Connection; onBack: () => void }) {
  const { user } = useAuth();
  const me = user!.uid;
  const other = conn.memberIds.find(x => x !== me)!;
  const toast = useToast(); const nav = useNavigate();
  const { profile: p, denied, loading } = usePeerProfile(other);
  const { msgs, error } = useMessages(conn.id);
  const { otherReadAt } = useReads(conn.id, me);
  const now = useNow(1000, serverNow);
  const remaining = conn.expiresAt.toMillis() - now;
  const live = conn.status === 'active' && remaining > 0;
  const [pending, setPending] = useState<Pending[]>([]);
  const [menu, setMenu] = useState(false); const [report, setReport] = useState<{ messageId?: string } | null>(null);
  const [blockOpen, setBlockOpen] = useState(false); const [blocking, setBlocking] = useState(false); const [zoom, setZoom] = useState('');
  const scroller = useRef<HTMLDivElement>(null); const stick = useRef(true);

  // mark as read when new incoming messages are visible
  const lastIncoming = useMemo(() => [...(msgs ?? [])].reverse().find(m => m.senderId !== me)?.id, [msgs, me]);
  useEffect(() => {
    if (!lastIncoming || document.hidden) return;
    markRead(conn.id, me);
  }, [lastIncoming, conn.id, me]);

  // drop pending items once their real message arrives
  useEffect(() => { if (msgs && pending.length) setPending(a => a.filter(x => x.status === 'failed' || x.kind === 'text' && !msgs.some(m => m.senderId === me && m.text === x.text && Date.now() - (m.createdAt?.toMillis() ?? 0) < 20_000) && true)); }, [msgs]); // eslint-disable-line

  useEffect(() => { const el = scroller.current; if (el && stick.current) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); }, [msgs?.length, pending.length]);
  const onScroll = () => { const el = scroller.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140; };

  const patch = useCallback((id: string, d: Partial<Pending>) => setPending(a => a.map(x => (x.tempId === id ? { ...x, ...d } : x))), []);
  const remove = useCallback((id: string) => setPending(a => a.filter(x => x.tempId !== id)), []);

  const sendText = useCallback((text: string, existing?: string) => {
    const tempId = existing ?? crypto.randomUUID(); stick.current = true;
    if (existing) patch(tempId, { status: 'sending', error: undefined }); else setPending(a => [...a, { tempId, kind: 'text', text, progress: 0, status: 'sending' }]);
    sendTextMsg(conn.id, me, text).then(() => remove(tempId)).catch(e => patch(tempId, { status: 'failed', error: e.message, retry: () => sendText(text, tempId) }));
  }, [conn.id, me, patch, remove]);

  const sendBlob = useCallback(async (kind: 'image' | 'voice', blob: Blob, extra: { durationMs?: number; waveform?: number[] }, existing?: string, previewUrl?: string) => {
    const tempId = existing ?? crypto.randomUUID(); stick.current = true;
    if (existing) patch(tempId, { status: 'sending', progress: 0, error: undefined });
    else setPending(a => [...a, { tempId, kind, previewUrl: previewUrl ?? URL.createObjectURL(blob), progress: 0, status: 'sending', ...extra }]);
    try {
      patch(tempId, { progress: 40 });
      if (kind === 'image') await sendImage(conn.id, me, blob); else await sendVoice(conn.id, me, blob, extra.durationMs ?? 0, extra.waveform ?? []);
      remove(tempId);
    } catch (e: any) {
      patch(tempId, { status: 'failed', error: e.message || 'Upload failed.', retry: () => sendBlob(kind, blob, extra, tempId) });
    }
  }, [conn.id, me, patch, remove]);

  const doBlock = async () => {
    setBlocking(true);
    try { await blockUser(me, other, conn.id); toast('Blocked. You will not be matched again.', 'success'); setBlockOpen(false); nav('/'); }
    catch (e: any) { toast(e.message, 'error'); setBlocking(false); }
  };

  // group messages by day
  const rows = useMemo(() => {
    const out: ({ kind: 'day'; label: string; key: string } | { kind: 'msg'; m: Message; first: boolean; last: boolean })[] = [];
    let lastDay = ''; const list = msgs ?? [];
    list.forEach((m, i) => {
      const t = m.createdAt?.toMillis() ?? Date.now(); const d = new Date(t).toDateString();
      if (d !== lastDay) { lastDay = d; out.push({ kind: 'day', label: d === new Date().toDateString() ? 'Today' : new Date(t).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' }), key: d }); }
      const prev = list[i - 1], next = list[i + 1];
      out.push({ kind: 'msg', m, first: !prev || prev.senderId !== m.senderId, last: !next || next.senderId !== m.senderId });
    });
    return out;
  }, [msgs]);

  const lastMineId = useMemo(() => [...(msgs ?? [])].reverse().find(m => m.senderId === me)?.id, [msgs, me]);
  const status = (m: Message) => {
    const t = m.createdAt?.toMillis(); if (!t) return { icon: <Clock size={12} />, text: 'Sending' };
    return t <= otherReadAt ? { icon: <CheckCheck size={13} color="var(--ember)" />, text: 'Seen' } : { icon: <Check size={13} />, text: 'Sent' };
  };
  const low = live && remaining < 3_600_000;

  if (denied) return <div className="chat"><Empty icon={<Ban size={30} />} title="Conversation unavailable">This person is no longer available.<div style={{ marginTop: 14 }}><Btn variant="ghost" onClick={onBack}>Back</Btn></div></Empty></div>;

  return (
    <div className="chat">
      <header className="chat-head">
        <button className="icon-btn" onClick={onBack} aria-label="Back" style={{ marginLeft: -6 }}><ArrowLeft size={20} /></button>
        <Link to={`/u/${other}`} className="row grow" style={{ minWidth: 0 }}>
          {loading || !p ? <Skeleton w={44} h={44} r="50%" /> : <Avatar uid={other} name={p.username} has={p.hasPhoto} version={p.photoVersion} size={44} />}
          <div style={{ minWidth: 0 }}>
            <div className="row truncate" style={{ gap: 6, fontWeight: 650, fontSize: 16 }}><span className="truncate">{p?.username ?? '…'}</span>{p?.verified && <Verified size={16} />}</div>
            <div className="mute truncate" style={{ fontSize: 12.5 }}>{p ? <>{flag(p.country)} {countryName(p.country)} · <Star size={11} style={{ verticalAlign: '-1px' }} /> {p.score ?? '—'}</> : ' '}</div>
          </div>
        </Link>
        {live ? <span className={`time-pill ${low ? 'low' : ''}`} role="timer" aria-label="Time remaining"><Clock size={14} />{fmtCountdown(remaining).text}</span> : <span className="kbd-tag">Ended</span>}
        <div style={{ position: 'relative' }}>
          <button className="icon-btn" aria-label="More" onClick={() => setMenu(m => !m)}><MoreVertical size={20} /></button>
          <AnimatePresence>
            {menu && (<>
              <div style={{ position: 'fixed', inset: 0, zIndex: 40 }} onClick={() => setMenu(false)} />
              <motion.div className="menu" initial={{ opacity: 0, scale: .94, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: .96 }} transition={{ duration: .15 }}>
                <button onClick={() => { setMenu(false); nav(`/u/${other}`); }}><UserRound size={16} />View profile</button>
                <button onClick={() => { setMenu(false); setReport({}); }}><Flag size={16} />Report</button>
                <button className="danger" onClick={() => { setMenu(false); setBlockOpen(true); }}><Ban size={16} />Block</button>
              </motion.div>
            </>)}
          </AnimatePresence>
        </div>
      </header>

      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        <div className="chat-inner">
          {msgs === null && <div className="stack" style={{ gap: 14 }}><Skeleton w="55%" h={44} r={18} /><div style={{ alignSelf: 'flex-end', width: '45%' }}><Skeleton h={44} r={18} /></div><Skeleton w="35%" h={44} r={18} /></div>}
          {error && <div className="empty"><AlertCircle /> Messages could not be loaded.</div>}
          {msgs && msgs.length === 0 && pending.length === 0 && !error && (
            <div className="empty"><h3>{live ? 'Say hello.' : 'No messages.'}</h3>{live && <div>You have {fmtCountdown(remaining).h} hours. Ask them something you'd actually want to know.</div>}</div>
          )}
          {rows.map(r => r.kind === 'day' ? <div className="day" key={r.key}>{r.label}</div> : (() => {
            const m = r.m, mine = m.senderId === me;
            return (
              <div key={m.id} className={`bubble-row ${mine ? 'mine' : 'theirs'}`} style={{ marginTop: r.first ? 8 : 0 }}>
                <div className="row" style={{ gap: 6, alignItems: 'center', flexDirection: mine ? 'row' : 'row-reverse' }}>
                  {!mine && <button className="icon-btn" style={{ width: 28, height: 28, opacity: .0, order: 2 }} onMouseEnter={e => (e.currentTarget.style.opacity = '1')} onMouseLeave={e => (e.currentTarget.style.opacity = '0')} onFocus={e => (e.currentTarget.style.opacity = '1')} onBlur={e => (e.currentTarget.style.opacity = '0')} onClick={() => setReport({ messageId: m.id })} aria-label="Report this message"><Flag size={13} /></button>}
                  {m.type === 'text' && <div className={`bubble ${!r.first ? 'joined-top' : ''}`}>{m.text}</div>}
                  {m.type === 'image' && <ChatImage m={m} onOpen={setZoom} />}
                  {m.type === 'voice' && <VoicePlayer id={m.id} bytes={m.bytes} mime={m.mime} durationMs={m.durationMs ?? 0} waveform={m.waveform ?? []} />}
                </div>
                {r.last && <div className="meta">{m.createdAt ? fmtTime(m.createdAt.toMillis()) : 'now'}{mine && m.id === lastMineId && <>{status(m).icon}{status(m).text}</>}</div>}
              </div>
            );
          })())}
          {pending.map(x => (
            <div key={x.tempId} className="bubble-row mine" style={{ opacity: x.status === 'failed' ? 1 : .75 }}>
              {x.kind === 'text' && <div className="bubble">{x.text}</div>}
              {x.kind === 'image' && <div style={{ position: 'relative' }}><img className="media-img" src={x.previewUrl} alt="Uploading" style={{ opacity: x.status === 'failed' ? .4 : .7, width: 240 }} /></div>}
              {x.kind === 'voice' && <div className="voice"><span className="mono" style={{ fontSize: 13 }}>Voice note · {Math.round((x.durationMs ?? 0) / 1000)}s</span></div>}
              {x.status === 'sending' && x.kind !== 'text' && <div className="progress" style={{ width: 200, marginTop: 6 }}><i style={{ width: `${x.progress}%` }} /></div>}
              {x.status === 'sending' && <div className="meta"><Clock size={12} />{x.kind === 'text' ? 'Sending' : 'Sending'}</div>}
              {x.status === 'failed' && (
                <div className="meta failed" role="alert" style={{ maxWidth: 340, textAlign: 'right', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                  <AlertCircle size={13} /> {x.error}
                  {x.retry && <button className="btn-quiet btn btn-sm" style={{ height: 24, padding: '0 8px' }} onClick={x.retry}><RotateCw size={12} />Retry</button>}
                  <button className="btn-quiet btn btn-sm" style={{ height: 24, padding: '0 8px' }} onClick={() => remove(x.tempId)}>Dismiss</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {live ? (
        <Composer onText={t => sendText(t)} onImage={f => sendBlob('image', f, {})} onVoice={(r: Recorded) => sendBlob('voice', r.blob, { durationMs: r.durationMs, waveform: r.waveform })} />
      ) : (
        <div className="ended-banner">
          <div className="serif" style={{ fontSize: 26 }}>This connection has ended.</div>
          <div className="mute" style={{ margin: '4px 0 14px' }}>{conn.status === 'blocked' ? 'The conversation was closed.' : 'Conversations are deleted a few days after they end.'}</div>
          {!conn.ratedBy?.[me] && <Link to={`/rate/${conn.id}`}><Btn><Star size={16} />Rate this connection</Btn></Link>}
        </div>
      )}

      <ReportModal open={!!report} onClose={() => setReport(null)} targetUid={other} connectionId={conn.id} messageId={report?.messageId} subject={p?.username ?? 'this person'} />
      <Modal open={blockOpen} onClose={() => setBlockOpen(false)} label="Block">
        <h2>Block {p?.username}?</h2>
        <p className="dim">This ends your connection immediately. They can't message you, see your profile, or be matched with you again. This is enforced by the database security rules.</p>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 18 }}><Btn variant="quiet" onClick={() => setBlockOpen(false)}>Cancel</Btn><Btn variant="danger" busy={blocking} onClick={doBlock}>Block</Btn></div>
      </Modal>
      <AnimatePresence>{zoom && <motion.div className="lightbox" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setZoom('')}><img src={zoom} alt="Shared, enlarged" /></motion.div>}</AnimatePresence>
    </div>
  );
}
