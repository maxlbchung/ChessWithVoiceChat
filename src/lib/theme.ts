// Dark mode is `data-theme="dark"` on <html>: tokens in src/glass.css, the rest
// in the "Dark mode" blocks of styles.css and landing.css. Off by default.
//
// It has to be set before first paint, or a dark page would flash white, so
// vite.config.ts puts THEME_BOOT in the <head> of all three pages. It reads the
// saved setting (store/settingsStore.ts) again when a page comes back from the
// back button's cache, or when another tab changes it.
export const THEME_BOOT =
  '(function(){function a(){var d=false;' +
  "try{d=JSON.parse(localStorage.getItem('vcc.settings.v1')||'{}').darkMode===true}catch(e){}" +
  "document.documentElement.dataset.theme=d?'dark':'light';" +
  "var m=document.querySelector('meta[name=theme-color]');if(m)m.content=d?'#0a161d':'#f6f9fa'}" +
  "a();window.applyTheme=a;addEventListener('pageshow',a);addEventListener('storage',a)})()";

/** Re-read the saved setting and restyle the page. */
export function applyTheme(): void {
  (globalThis as { applyTheme?: () => void }).applyTheme?.();
}
