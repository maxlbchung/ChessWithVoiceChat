// The landing page's only script: the glass (lenses, titles — same module as
// the app, src/lib/glass.ts) and the sounds.
import { startGlass } from '../src/lib/glass';
import { startLeavePage } from '../src/lib/leavePage';
import { setMasterVolume, warmUp } from '../src/lib/sfx';

startGlass();

// The volume chosen in the app's settings (store/settingsStore.ts), which this
// page doesn't load.
let volume = 0.8;
try {
  const saved = JSON.parse(localStorage.getItem('vcc.settings.v1') ?? '{}').volume;
  if (typeof saved === 'number') volume = saved;
} catch { /* keep the default */ }
setMasterVolume(volume);
if ('requestIdleCallback' in window) requestIdleCallback(warmUp);
else setTimeout(warmUp, 400);

startLeavePage();
