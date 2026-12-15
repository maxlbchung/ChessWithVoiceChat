// Shared bits for the Party page: clocks, player chips, voice, chat, the
// board-annotation overlay (vote arrows, Mind-and-Hand rings), and the
// interactive PartyBoard wrapper around MergeBoard.

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MergeBoard } from '../../components/MergeBoard';
import { PromotionPicker, type PromotionLetter } from '../../components/PromotionPicker';
import { ChatComposer } from '../../components/ChatComposer';
import { CustomSelect } from '../../components/CustomSelect';
import type { PieceLetter } from '../../lib/mergeChess';
import { useVolume } from '../../lib/voiceMeter';
import { formatClock } from '../../lib/timeControls';
import { renderChatText } from '../../lib/linkify';
import * as sfx from '../../lib/sfx';
import { fenToBoard, legalMovesFrom, turnOf, type Side } from '../../lib/party/chessCore';
import { isSeatMode, MODE_LABELS, teamName } from '../../lib/party/room';
import type { PartyController, PartySnapshot } from '../../lib/party/controller';
import type { ChatLine, PartyGame, PartyMode, PartyPlayer, RoomView, TeamId } from '../../lib/party/types';

export type PartyProps = { snap: PartySnapshot; ctrl: PartyController };

export const TEAM_CLASS: Record<TeamId, string> = { A: 'team-a', B: 'team-b' };

// Host clock as seen from this tab, re-rendered every `ms`.
export function useHostNow(offset: number, ms = 100): number {
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setT(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return t - offset;
}

export function me(view: RoomView, myId: string): PartyPlayer | undefined {
  return view.players.find((p) => p.id === myId);
}

// ── Sounds ───────────────────────────────────────────────────────────────

export function useEventSfx(game: PartyGame | null, myTeam: TeamId | null) {
  const last = useRef<string | null>(null);
  const key = game?.event ? `${game.id}:${game.event.seq}` : null;
  useEffect(() => {
    if (!game?.event || !key) return;
    const prev = last.current;
    last.current = key;
    if (prev === key) return;
    // First snapshot of this game we've seen (joined mid-game, or the page
    // remounted): don't replay a stale event — only a game's very first one.
    if ((prev === null || !prev.startsWith(game.id + ':')) && game.event.seq > 1) return;
    switch (game.event.kind) {
      case 'capture': sfx.playCapture(); break;
      case 'castle': sfx.playCastle(); break;
      case 'drop': sfx.playPlace(); break;
      case 'check': sfx.playCheck(); break;
      case 'pick': sfx.playSelect(); break;
      case 'end':
        if (game.result?.winner && game.result.winner === myTeam) sfx.playWin();
        break;
      default: sfx.playMove();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

// ── Small display pieces ─────────────────────────────────────────────────

export function TeamTag({ team, suffix }: { team: TeamId; suffix?: ReactNode }) {
  return (
    <span className={`party-team-tag ${TEAM_CLASS[team]}`}>
      <span className="party-team-swatch" aria-hidden />
      {teamName(team)}
      {suffix}
    </span>
  );
}

export function Avatar({ player, src, size = 36 }: { player: PartyPlayer; src?: string; size?: number }) {
  return (
    <span className="party-avatar" style={{ width: size, height: size }}>
      {src ? <img src={src} alt="" /> : <span>{(player.handle[0] ?? '?').toUpperCase()}</span>}
    </span>
  );
}

function VoiceMark({ player, stream }: { player: PartyPlayer; stream: MediaStream | null }) {
  const vol = useVolume(player.voice.on && player.voice.mic ? stream : null);
  if (!player.voice.on) return null;
  const speaking = player.voice.mic && vol > 0.25;
  return (
    <span
      className={`party-voice-mark${player.voice.mic ? '' : ' muted'}${speaking ? ' speaking' : ''}`}
      title={player.voice.mic ? 'Voice on' : 'Mic muted'}
      style={{ ['--vol' as string]: vol.toFixed(2) }}
      aria-label={player.voice.mic ? 'Voice on' : 'Mic muted'}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d="M3 9v6h4l5 5V4L7 9H3z" />
        <path d="M14.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02z" />
      </svg>
    </span>
  );
}

export function PlayerChip({
  player,
  snap,
  role,
  compact,
  children,
}: {
  player: PartyPlayer;
  snap: PartySnapshot;
  role?: ReactNode;
  compact?: boolean;
  children?: ReactNode;
}) {
  const isMe = player.id === snap.myId;
  const stream = isMe ? snap.voice.local : snap.voice.streams[player.id] ?? null;
  return (
    <div
      className={`party-chip${player.team ? ' ' + TEAM_CLASS[player.team] : ''}${player.connected ? '' : ' offline'}${compact ? ' compact' : ''}${isMe ? ' is-me' : ''}`}
    >
      <Avatar player={player} src={snap.avatars[player.id]} size={compact ? 28 : 36} />
      <span className="party-chip-meta">
        <span className="party-chip-name">
          {player.handle}
          {isMe && <span className="party-you"> (you)</span>}
          {player.isHost && <span className="party-host-tag">host</span>}
        </span>
        <span className="party-chip-sub">
          {!player.connected ? <span className="neg">disconnected</span> : role ?? <span className="mono">{player.rating}</span>}
        </span>
      </span>
      <VoiceMark player={player} stream={stream} />
      {children}
    </div>
  );
}

export function ClockText({ ms, running, untimed }: { ms: number; running: boolean; untimed?: boolean }) {
  if (untimed) return <span className="party-clock untimed">—</span>;
  const low = ms < 20_000;
  return (
    <span className={`party-clock${running ? ' running' : ''}${low ? ' low' : ''}`}>{formatClock(ms)}</span>
  );
}

export function Notice({ snap }: { snap: PartySnapshot }) {
  const [shown, setShown] = useState<{ text: string; key: number } | null>(null);
  useEffect(() => {
    if (!snap.notice) return;
    setShown(snap.notice);
    const t = setTimeout(() => setShown(null), 3200);
    return () => clearTimeout(t);
  }, [snap.notice]);
  if (!shown) return null;
  return (
    <div className="party-notice" role="status" key={shown.key}>
      {shown.text}
    </div>
  );
}

// ── Seat assignment (host) ───────────────────────────────────────────────

export function seatLabel(mode: PartyMode, slot: number): string {
  if (mode === 'bughouse') return `Board ${slot + 1}`;
  if (mode === 'handbrain') return slot === 0 ? 'Seat 1' : 'Seat 2';
  return '';
}

export function SeatSelect({ view, player, onAssign }: { view: RoomView; player: PartyPlayer; onAssign: (team: TeamId | null, slot: number) => void }) {
  const mode = view.settings.mode;
  const value = player.team ? (isSeatMode(mode) ? `${player.team}${player.slot}` : player.team) : 'spec';
  const options = [{ value: 'spec', label: 'Spectator' }];
  for (const team of ['A', 'B'] as TeamId[]) {
    if (isSeatMode(mode)) {
      for (const slot of [0, 1]) {
        options.push({ value: `${team}${slot}`, label: `${teamName(team)} · ${seatLabel(mode, slot)}` });
      }
    } else {
      options.push({ value: team, label: teamName(team) });
    }
  }
  return (
    <CustomSelect
      className="free-play-select party-seat-select"
      aria-label={`Seat for ${player.handle}`}
      value={value}
      options={options}
      onChange={(v) => {
        if (v === 'spec') onAssign(null, 0);
        else onAssign(v[0] as TeamId, Number(v[1] ?? 0));
      }}
    />
  );
}

// ── Voice ────────────────────────────────────────────────────────────────

function RemoteAudio({ stream, muted }: { stream: MediaStream; muted: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.muted = muted;
    el.play().catch(() => {});
  }, [stream, muted]);
  return <audio ref={ref} autoPlay playsInline />;
}

function VoicePanelView({ snap, ctrl }: PartyProps) {
  const v = snap.voice;
  const talkers = snap.view?.players.filter((p) => p.voice.on && p.connected).length ?? 0;
  return (
    <div className="party-panel party-voice">
      <div className="party-panel-head">
        <span className="label-caps">Voice</span>
        <span className="muted small mono">{talkers} on</span>
      </div>
      {Object.entries(v.streams).map(([id, s]) => (
        <RemoteAudio key={id} stream={s} muted={!v.speaker} />
      ))}
      {!v.active ? (
        <button className="voice-btn primary" onClick={() => void ctrl.startVoice()}>
          🎙 Join voice
        </button>
      ) : (
        <div className="party-voice-row">
          <button className={`voice-btn ${v.mic ? 'on' : 'off'}`} onClick={() => ctrl.toggleMic()}>
            {v.mic ? '🎙 Mic on' : '🔇 Mic off'}
          </button>
          <button className={`voice-btn ${v.speaker ? 'on' : 'off'}`} onClick={() => ctrl.toggleSpeaker()}>
            {v.speaker ? '🔊 Sound on' : '🔈 Sound off'}
          </button>
          <button className="voice-btn" onClick={() => ctrl.stopVoice()}>Leave voice</button>
        </div>
      )}
      {v.error && <div className="status-msg error small">{v.error}</div>}
    </div>
  );
}
// Memoized: the party game re-renders every 100 ms for its clocks.
export const VoicePanel = memo(VoicePanelView);

// ── Chat ─────────────────────────────────────────────────────────────────

function ChatPanelView({ chat, myId, onSend }: { chat: ChatLine[]; myId: string; onSend: (text: string) => void }) {
  const [input, setInput] = useState('');
  const logRef = useRef<HTMLDivElement>(null);
  const lastId = chat.at(-1)?.id ?? 0;
  const seen = useRef(lastId);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (lastId > seen.current) {
      const fresh = chat.filter((c) => c.id > seen.current);
      if (fresh.some((c) => c.from && c.from !== myId)) sfx.playChat();
      seen.current = lastId;
    }
  }, [lastId, chat, myId]);
  return (
    <div className="chat-panel party-chat">
      <div className="chat-log" ref={logRef}>
        {chat.length === 0 && <div className="muted small">No messages yet.</div>}
        {chat.map((m) =>
          m.from ? (
            <div key={m.id} className={`chat-msg ${m.from === myId ? 'me' : 'opp'}`}>
              <span className="chat-from">{m.handle}:</span> {renderChatText(m.text)}
            </div>
          ) : (
            <div key={m.id} className="chat-msg party-sys">
              {m.text}
            </div>
          ),
        )}
      </div>
      <ChatComposer
        value={input}
        onChange={setInput}
        onSend={(text, opts) => {
          const t = text.trim();
          if (!t) return;
          onSend(t);
          if (opts?.clearInput !== false) setInput('');
        }}
      />
    </div>
  );
}
// Memoized: the party game re-renders every 100 ms for its clocks.
export const ChatPanel = memo(ChatPanelView);

// ── Board overlay (arrows / rings) ───────────────────────────────────────

export type OverlayArrow = { from: string; to: string; label?: string; tone: 'mine' | 'team' | 'played' };

function center(sq: string, orientation: 'white' | 'black'): { x: number; y: number } {
  const file = sq.charCodeAt(0) - 97;
  const rank = Number(sq[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { x: col + 0.5, y: row + 0.5 };
}

export function BoardOverlay({
  orientation,
  arrows = [],
  rings = [],
}: {
  orientation: 'white' | 'black';
  arrows?: OverlayArrow[];
  rings?: string[];
}) {
  if (arrows.length === 0 && rings.length === 0) return null;
  return (
    <svg className="party-board-overlay" viewBox="0 0 8 8" aria-hidden>
      {rings.map((sq) => {
        const c = center(sq, orientation);
        return <circle key={`r${sq}`} className="party-ring" cx={c.x} cy={c.y} r={0.43} />;
      })}
      {arrows.map((a, i) => {
        const f = center(a.from, orientation);
        const t = center(a.to, orientation);
        const dx = t.x - f.x;
        const dy = t.y - f.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const head = 0.34;
        const tipX = t.x - ux * 0.12;
        const tipY = t.y - uy * 0.12;
        const baseX = tipX - ux * head;
        const baseY = tipY - uy * head;
        const px = -uy * 0.2;
        const py = ux * 0.2;
        return (
          <g key={`a${i}-${a.from}${a.to}`} className={`party-arrow tone-${a.tone}`}>
            <line x1={f.x + ux * 0.18} y1={f.y + uy * 0.18} x2={baseX} y2={baseY} />
            <polygon points={`${tipX},${tipY} ${baseX + px},${baseY + py} ${baseX - px},${baseY - py}`} />
            {a.label && (
              <g className="party-arrow-badge" transform={`translate(${t.x + 0.28} ${t.y - 0.28})`}>
                <circle r={0.2} />
                <text dy={0.07}>{a.label}</text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

// ── Interactive board ────────────────────────────────────────────────────

export type ArmedDrop = { letter: string; squares: string[] };

export function PartyBoard({
  fen,
  orientation,
  interactive,
  onMove,
  canSelect,
  lastMove,
  armedDrop,
  onDrop,
  onSpawnDrop,
  onCancelDrop,
  overlay,
  countdown,
  finish,
  paused,
  boardId,
}: {
  fen: string;
  orientation: 'white' | 'black';
  interactive: boolean;
  onMove: (uci: string) => void;
  // Extra filter on which of the mover's pieces may be picked up.
  canSelect?: (sq: string) => boolean;
  lastMove?: { from: string | null; to: string } | null;
  armedDrop?: ArmedDrop | null;
  onDrop?: (sq: string) => void;
  onSpawnDrop?: (letter: PieceLetter, sq: string) => void;
  onCancelDrop?: () => void;
  overlay?: ReactNode;
  countdown?: number | null;
  finish?: { victor: string; reason: string; key: string } | null;
  paused?: string | null;
  boardId: string;
}) {
  const board = useMemo(() => fenToBoard(fen), [fen]);
  const side: Side = turnOf(fen);
  const [selected, setSelected] = useState<string | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string } | null>(null);

  // A new position (or losing the turn) clears any half-made move.
  useEffect(() => {
    setSelected(null);
    setPromo(null);
  }, [fen, interactive]);

  const pieceAt = (sq: string) => board[(8 - Number(sq[1])) * 8 + (sq.charCodeAt(0) - 97)];
  const selectable = (sq: string) => {
    const p = pieceAt(sq);
    return !!p && p.color === side && (!canSelect || canSelect(sq));
  };
  const moves = useMemo(() => (selected ? legalMovesFrom(fen, selected) : []), [fen, selected]);

  const tryMove = (from: string, to: string): boolean => {
    const ms = legalMovesFrom(fen, from).filter((m) => m.to === to);
    if (ms.length === 0) return false;
    if (ms.some((m) => m.promotion)) {
      setSelected(from);
      setPromo({ from, to });
      return true;
    }
    onMove(ms[0].uci);
    setSelected(null);
    return true;
  };

  const onSquareClick = (sq: string) => {
    if (!interactive) return;
    if (armedDrop) {
      if (armedDrop.squares.includes(sq)) onDrop?.(sq);
      else onCancelDrop?.();
      return;
    }
    if (selected && selected !== sq && tryMove(selected, sq)) return;
    if (selected === sq) {
      setSelected(null);
      return;
    }
    if (selectable(sq)) {
      setSelected(sq);
      sfx.playSelect();
    } else {
      setSelected(null);
    }
  };

  const targets = armedDrop
    ? armedDrop.squares.map((to) => ({ to, isCapture: false, isMerge: false }))
    : moves.map((m) => ({ to: m.to, isCapture: m.isCapture, isMerge: false }));

  return (
    <div className={`board-wrap party-board-wrap${paused ? ' paused' : ''}`} data-board={boardId}>
      <MergeBoard
        board={board}
        orientation={orientation}
        selectedSquare={armedDrop ? null : selected}
        legalTargets={interactive ? targets : []}
        onSquareClick={onSquareClick}
        onPieceDrop={(from, to) => {
          if (!interactive || !selectable(from)) return false;
          return tryMove(from, to);
        }}
        onDragStartSquare={(from) => {
          if (interactive && selectable(from)) setSelected(from);
        }}
        onSpawn={onSpawnDrop}
        ghostSpawn={armedDrop ? { letter: armedDrop.letter } : null}
        interactive={interactive}
        draggable={interactive}
        lastMove={lastMove && lastMove.from ? { from: lastMove.from, to: lastMove.to } : lastMove ? { from: lastMove.to, to: lastMove.to } : null}
      />
      {overlay}
      {promo && (
        <PromotionPicker
          square={promo.to}
          color={side}
          orientation={orientation}
          onPick={(letter: PromotionLetter) => {
            onMove(`${promo.from}${promo.to}${letter.toLowerCase()}`);
            setPromo(null);
            setSelected(null);
          }}
          onCancel={() => setPromo(null)}
        />
      )}
      {countdown != null && countdown > 0 && (
        <div className="party-countdown" key={countdown}>
          <span>{countdown}</span>
        </div>
      )}
      {paused && countdown == null && (
        <div className="party-paused">
          <span className="label-caps">Paused</span>
        </div>
      )}
      {finish && (
        <div className="board-finish-overlay" key={finish.key}>
          <div className="victor">{finish.victor}</div>
          <div className="reason">{finish.reason}</div>
        </div>
      )}
    </div>
  );
}

// ── Moves list ───────────────────────────────────────────────────────────

export function moveLines(log: string[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < log.length; i += 2) {
    lines.push(`${i / 2 + 1}. ${log[i]}${log[i + 1] ? '  ' + log[i + 1] : ''}`);
  }
  return lines;
}

function MovesListView({ log, title }: { log: string[]; title?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [log.length]);
  const lines = moveLines(log);
  return (
    <div className="moves-panel party-moves" ref={ref}>
      {title && <div className="label-caps party-moves-title">{title}</div>}
      {lines.length === 0 ? <div className="muted small">No moves yet.</div> : lines.map((l, i) => <div key={i} className="moves-line">{l}</div>)}
    </div>
  );
}
// Memoized: the party game re-renders every 100 ms for its clocks.
export const MovesList = memo(MovesListView);

export function modeLabel(mode: PartyMode): string {
  return MODE_LABELS[mode];
}
