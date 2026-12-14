import { useParams } from 'react-router-dom';
import { peekLobbyHandoff } from '../store/lobbyHandoff';
import { getTimeControl } from '../lib/timeControls';
import { GAME_PAGES } from './gamePages';

// Tiny dispatcher: peeks at the pending handoff (without consuming it) to
// decide which game component to mount, then that component takes the handoff
// itself. This keeps each game-mode component self-contained. No handoff (or
// an unknown time control) falls through to the normal-chess page.
//
// Each page is its own lazily-loaded chunk (see gamePages.ts). The lobby
// preloads it before navigating here, so in the normal flow this renders
// synchronously; only a cold /play/ URL suspends briefly.
//
// `key={gameId}` forces a clean remount when navigating to a rematch — same
// component type but every useState/useRef gets fresh state. The shared
// PeerSession is preserved across this remount via the rematch-pending flag
// in lobbyHandoff (see useRematch).
export function GameRoute() {
  const { gameId } = useParams<{ gameId: string }>();
  const handoff = gameId ? peekLobbyHandoff(gameId) : null;
  const variant = (handoff && getTimeControl(handoff.timeControlId)?.variant) || 'normal';
  const Page = GAME_PAGES[variant];
  return <Page key={gameId} />;
}
