import { useEffect } from 'react';
import { useIdentityStore } from '../store/identityStore';
import { APP_VERSION } from '../lib/version';
import { paintWashes } from '../lib/watercolor';
import { useGlobalClickSfx } from '../lib/pageSetup';
import { UserChip } from '../components/UserChip';
import { Party } from '../pages/Party';

// Page chrome for the standalone Party page: the same top bar, paper and
// footer as the game app (components/Layout.tsx), minus the app's nav — the
// party is its own destination, reached from the landing page.
export function PartyShell() {
  const { loaded, load } = useIdentityStore();

  useEffect(() => {
    if (!loaded) load();
  }, [loaded, load]);

  useEffect(() => {
    paintWashes();
  }, []);

  useGlobalClickSfx();

  return (
    <div className="app-shell party-shell">
      <header className="topbar">
        {/* Back to the static landing page, one level up from /party/
            (relative so it still resolves under a non-root base). */}
        <a href="../" className="brand">
          <span className="brand-mark">♞</span>
          <span className="brand-text">Chessicles</span>
        </a>
        <span className="party-shell-label">Party</span>
        <UserChip />
      </header>
      <main className="main">
        <Party />
      </main>
      <footer className="footer">
        <span>P2P • host-run rooms • no central server for play</span>
      </footer>
      <div className="version-tag" aria-hidden>v{APP_VERSION}</div>
    </div>
  );
}
