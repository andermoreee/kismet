import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { MessageCircle, Star } from 'lucide-react';
import { serverNow } from '../lib/clock';
import { countryName, flag } from '../lib/countries';
import { Avatar, Btn, Skeleton, Verified } from '../components/ui';
import { Countdown, Dial } from '../components/Dial';
import { useAuth } from '../state/auth';
import { useConns, useNow, usePeerProfile } from '../state/data';
import type { Connection } from '../lib/types';

export default function HomePage() {
  const { user, profile } = useAuth();
  const conns = useConns();
  const now = useNow(1000, serverNow);

  const { active, justEnded } = useMemo(() => {
    const list = conns ?? [];
    const active = list.find(c => c.status === 'active');
    const justEnded = list.find(c => c.status !== 'active' && !c.ratedBy?.[user!.uid] && c.msgCounts && Date.now() - (c.expiresAt?.toMillis() ?? 0) < 7 * 86400_000);
    return { active, justEnded };
  }, [conns, user]);

  if (!conns) return <HomeSkeleton />;
  const live = active && active.expiresAt.toMillis() > now;
  const view = live ? 'match' : active ? 'closing' : justEnded ? 'ended' : 'waiting';

  return (
    <div className="page">
      <AnimatePresence mode="wait">
        <motion.div key={view + (live ? active!.id : justEnded?.id ?? '')} initial={{ opacity: 0, scale: .985 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.015, filter: 'blur(6px)' }} transition={{ duration: .5, ease: [0.22, 1, 0.36, 1] }}>
          {view === 'match' && <MatchView c={active!} remaining={active!.expiresAt.toMillis() - now} me={user!.uid} />}
          {view === 'closing' && <EndedView c={active!} closing />}
          {view === 'ended' && <EndedView c={justEnded!} />}
          {view === 'waiting' && <WaitingView name={profile?.username ?? ''} />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function HomeSkeleton() {
  return <div className="page"><div className="match-grid"><div className="stack"><Skeleton w={120} h={14} /><Skeleton h={90} /><Skeleton w="70%" h={20} /><Skeleton w="50%" h={60} /></div><div className="center"><Skeleton w={380} h={380} r="50%" /></div></div></div>;
}

function MatchView({ c, remaining, me }: { c: Connection; remaining: number; me: string }) {
  const other = c.memberIds.find(x => x !== me)!;
  const { profile: p, loading } = usePeerProfile(other);
  const nav = useNavigate();
  const low = remaining < 3_600_000;
  return (
    <div className="match-grid">
      <div>
        <div className="row eyebrow"><span className="live"><i /> Live connection</span><span>·</span><span>Today's stranger</span></div>
        {loading || !p ? <div className="stack" style={{ marginTop: 20 }}><Skeleton h={96} /><Skeleton w="60%" /></div> : (
          <>
            <motion.h1 className="match-name" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .15, duration: .7, ease: [0.22, 1, 0.36, 1] }}>
              {p.username}{p.verified && <> <Verified size={40} /></>}
            </motion.h1>
            <div className="row" style={{ fontSize: 17, marginBottom: 18, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 24 }}>{flag(p.country)}</span><span className="dim">{countryName(p.country)}</span>
              <span className="mute">·</span>
              <span className="row dim" style={{ gap: 6 }}><Star size={15} color="var(--ember)" fill="var(--ember)" />{p.score ?? '—'}<span className="mute" style={{ fontSize: 13 }}>{p.provisional ? 'provisional' : 'community score'}</span></span>
            </div>
            {p.bio && <p className="serif" style={{ fontSize: 26, lineHeight: 1.25, margin: '0 0 18px', maxWidth: 520, color: 'var(--paper-2)' }}>&ldquo;{p.bio}&rdquo;</p>}
            {p.interests?.length > 0 && <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 28 }}>{p.interests.map(i => <span className="chip" key={i}>{i}</span>)}</div>}
          </>
        )}
        <div className="eyebrow" style={{ marginBottom: 12 }}>{low ? 'Last hour' : 'Time remaining'}</div>
        <div style={{ color: low ? '#ff8b8f' : undefined, marginBottom: 28 }}><Countdown ms={remaining} /></div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Btn size="lg" onClick={() => nav(`/messages/${c.id}`)}><MessageCircle size={18} />Open conversation</Btn>
          <Btn variant="ghost" size="lg" onClick={() => nav(`/u/${other}`)}>View profile</Btn>
        </div>
        <p className="mute" style={{ fontSize: 13.5, marginTop: 22, maxWidth: 440 }}>When the clock hits zero this chat closes for good and a new stranger is on the way. Make it count.</p>
      </div>
      <Dial remainingMs={remaining}>
        {p ? <Avatar uid={other} name={p.username} has={p.hasPhoto} version={p.photoVersion} size="fill" /> : <Skeleton r="50%" h="100%" />}
      </Dial>
    </div>
  );
}

function EndedView({ c, closing }: { c: Connection; closing?: boolean }) {
  const { user } = useAuth();
  const other = c.memberIds.find(x => x !== user!.uid)!;
  const { profile: p } = usePeerProfile(other);
  return (
    <div className="match-grid">
      <div>
        <div className="eyebrow">{closing ? 'Wrapping up' : c.status === 'active' ? '' : 'Connection ended'}</div>
        <h1 className="page-title" style={{ fontSize: 'clamp(46px, 7vw, 92px)', margin: '14px 0 18px' }}>
          {closing ? 'That was your 24 hours.' : <>Your 24 hours with <em style={{ color: 'var(--ember)' }}>{p?.username ?? 'them'}</em> are over.</>}
        </h1>
        <p className="dim" style={{ fontSize: 18, maxWidth: 460 }}>
          {closing ? 'Closing the conversation and preparing your next match…' : 'How was it? Your rating is private and helps keep the community good. Your next stranger is being chosen now.'}
        </p>
        {!closing && (
          <div className="row" style={{ marginTop: 28, flexWrap: 'wrap' }}>
            <Link to={`/rate/${c.id}`}><Btn size="lg"><Star size={18} />Rate this connection</Btn></Link>
            <Link to={`/messages/${c.id}`}><Btn size="lg" variant="ghost">Read the chat</Btn></Link>
          </div>
        )}
      </div>
      <Dial remainingMs={0}>{p ? <Avatar uid={other} name={p.username} has={p.hasPhoto} version={p.photoVersion} size="fill" /> : null}</Dial>
    </div>
  );
}

function WaitingView({ name }: { name: string }) {
  const { profile } = useAuth();
  return (
    <div className="match-grid">
      <div>
        <div className="eyebrow live"><i /> In the pool</div>
        <h1 className="page-title" style={{ fontSize: 'clamp(46px, 7vw, 92px)', margin: '14px 0 18px' }}>Finding your next<br /><em style={{ color: 'var(--ember)' }}>stranger</em>.</h1>
        <p className="dim" style={{ fontSize: 18, maxWidth: 480 }}>{name}, you're in the pool. Kismet runs without a server, so pairings are made by people who have the app open: while this page is open it looks for someone free every minute. Leave it open for a bit and your connection starts the moment you're paired.</p>
        {profile && !profile.matchable && <p className="hint" style={{ marginTop: 14 }}>Matching is switched off in Settings, so you will not be paired.</p>}
      </div>
      <Dial searching><div className="avatar" style={{ width: '100%', height: '100%', background: 'var(--ink-2)' }}><span className="serif" style={{ fontSize: 120, color: 'var(--faint)' }}>?</span></div></Dial>
    </div>
  );
}
