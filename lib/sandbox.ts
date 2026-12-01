import { AppFile } from './types';

/**
 * Compiles App Builder sandbox files into an isolated, CSP-hardened HTML srcDoc string.
 * Designed strictly for `sandbox="allow-scripts"` iframes (no allow-same-origin, zero parent token access).
 */
export function compileSandboxedSrcDoc(
  files: AppFile[],
  options: { includeConsoleBridge?: boolean } = {}
): string {
  const html = files.find((f) => f.path === 'index.html')?.content || '<p>Missing index.html</p>';
  const rawCss = files.find((f) => f.path === 'styles.css')?.content || '';
  const rawJs = files.find((f) => f.path === 'app.js')?.content || '';

  const safeCss = rawCss.replace(/<\/style/gi, '<\\/style');
  const safeJs = rawJs.replace(/<\/script/gi, '<\\/script');

  const cspMeta =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: https:; connect-src \'none\'; form-action \'none\';" />';

  const bridgeScript = options.includeConsoleBridge
    ? `<script>
      (function(){
        const send = (level, args) => {
          try {
            window.parent.postMessage({
              __forgeSandbox: true,
              level,
              message: args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')
            }, '*');
          } catch {}
        };
        const origLog = console.log;
        const origWarn = console.warn;
        const origErr = console.error;
        console.log = (...a) => { send('log', a); origLog.apply(console, a); };
        console.warn = (...a) => { send('warn', a); origWarn.apply(console, a); };
        console.error = (...a) => { send('error', a); origErr.apply(console, a); };
        window.onerror = (msg, _src, line) => {
          send('error', ['Runtime error (line ' + line + '): ' + msg]);
        };
      })();
    </script>`
    : '';

  // Strip any external script/iframe tags from untrusted HTML before compiling
  const sanitizedHtml = html
    .replace(/<script\b[^>]*src=["'](?!app\.js["'])[^"']*["'][^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');

  const withCsp = /<head>/i.test(sanitizedHtml)
    ? sanitizedHtml.replace(/<head>/i, `<head>${cspMeta}`)
    : `${cspMeta}${sanitizedHtml}`;

  return withCsp
    .replace(/<link\s+rel=["']stylesheet["']\s+href=["']styles\.css["']\s*\/?>/i, `<style>${safeCss}</style>`)
    .replace(/<script\s+src=["']app\.js["']\s*><\/script>/i, `${bridgeScript}<script>${safeJs}</script>`);
}
