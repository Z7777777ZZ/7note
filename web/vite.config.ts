import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Strip redundant .woff/.ttf fallbacks from KaTeX CSS (macOS 13+ WebKit supports woff2 natively) and emit a clean katex-print.css for PDF export. */
function stripKatexLegacyFonts(css: string): string {
  return css.replace(
    /,url\(fonts\/[^)]+\.woff\)\s*format\("woff"\),url\(fonts\/[^)]+\.ttf\)\s*format\("truetype"\)/g,
    '',
  );
}

function katexWoff2Plugin(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('katex') && id.endsWith('.css')) {
        return { code: stripKatexLegacyFonts(code), map: null };
      }
      return null;
    },
    generateBundle() {
      const katexCssPath = path.resolve(import.meta.dirname, 'node_modules/katex/dist/katex.min.css');
      if (fs.existsSync(katexCssPath)) {
        const raw = fs.readFileSync(katexCssPath, 'utf8');
        this.emitFile({
          type: 'asset',
          fileName: 'katex-print.css',
          source: stripKatexLegacyFonts(raw),
        });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [katexWoff2Plugin()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'safari16',
    sourcemap: false,
    chunkSizeWarningLimit: 1100,
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((n) => n.endsWith('.woff2'))) {
            return 'fonts/[name][extname]';
          }
          return 'assets/[name]-[hash][extname]';
        },
      },
    },
  },
});
