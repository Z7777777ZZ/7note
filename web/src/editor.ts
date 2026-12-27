import { Editor, Extension, InputRule, Mark } from '@tiptap/core';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import {
  HtmlBlock,
  InlineHtmlImage,
  KbdMark,
  refreshHtmlBlockPreviews,
  setHtmlRuntimeContext,
  SubscriptMark,
  SuperscriptMark,
} from './html';
import { closeLinkPopover, openLinkPopover } from './linkPopover';
import { BlockMath, closeMathPopover, InlineMath } from './math';
import type { CopiedFormat, FormattingState, OutlineItem } from './types';

const lowlight = createLowlight(common);

const LANGUAGES = [
  'plaintext',
  'markdown',
  'swift',
  'typescript',
  'javascript',
  'python',
  'bash',
  'json',
  'html',
  'css',
  'sql',
  'go',
  'rust',
  'java',
  'cpp',
  'yaml',
];

const COPY_ICON = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

/** Gemini-style rounded code block card with language selector and copy button */
const GeminiCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'code-card';

      const header = document.createElement('div');
      header.className = 'code-card-header';
      header.contentEditable = 'false';

      const select = document.createElement('select');
      select.className = 'code-lang-select';
      select.title = '代码语言';

      const currentLang = (node.attrs.language as string) || 'plaintext';
      dom.dataset.lang = currentLang;
      const options = LANGUAGES.includes(currentLang) ? LANGUAGES : [currentLang, ...LANGUAGES];
      for (const lang of options) {
        const opt = document.createElement('option');
        opt.value = lang === 'plaintext' ? '' : lang;
        opt.textContent = lang;
        if ((lang === 'plaintext' && !node.attrs.language) || lang === currentLang) {
          opt.selected = true;
        }
        select.appendChild(opt);
      }

      select.addEventListener('change', () => {
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor
          .chain()
          .focus()
          .command(({ tr }) => {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, language: select.value || null });
            return true;
          })
          .run();
      });

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn';
      copyBtn.innerHTML = `${COPY_ICON}<span>复制</span>`;

      let currentText = node.textContent;
      copyBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        navigator.clipboard?.writeText(currentText).catch(() => {});
        const label = copyBtn.querySelector('span');
        if (label) {
          label.textContent = '已复制';
          window.setTimeout(() => {
            label.textContent = '复制';
          }, 1200);
        }
      });

      header.append(select, copyBtn);

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.appendChild(code);
      dom.append(header, pre);

      return {
        dom,
        contentDOM: code,
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false;
          currentText = updatedNode.textContent;
          const lang = (updatedNode.attrs.language as string) || '';
          dom.dataset.lang = lang || 'plaintext';
          if (select.value !== lang) {
            if (lang && !Array.from(select.options).some((o) => o.value === lang)) {
              const opt = document.createElement('option');
              opt.value = lang;
              opt.textContent = lang;
              select.appendChild(opt);
            }
            select.value = lang;
          }
          return true;
        },
        stopEvent(event) {
          return header.contains(event.target as globalThis.Node);
        },
        ignoreMutation(mutation) {
          return header.contains(mutation.target);
        },
      };
    };
  },
});

interface SearchState {
  query: string;
  activeIndex: number;
  matches: Array<{ from: number; to: number }>;
}

const searchPluginKey = new PluginKey<SearchState>('sevenNoteSearch');

function findMatchesInDoc(doc: Editor['state']['doc'], query: string): Array<{ from: number; to: number }> {
  if (!query) return [];
  const lowerQuery = query.toLowerCase();
  const matches: Array<{ from: number; to: number }> = [];

  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    const text = node.text.toLowerCase();
    let idx = text.indexOf(lowerQuery);
    while (idx !== -1) {
      matches.push({ from: pos + idx, to: pos + idx + query.length });
      idx = text.indexOf(lowerQuery, idx + Math.max(1, query.length));
    }
  });
  return matches;
}

const SearchHighlight = Extension.create({
  name: 'searchHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchPluginKey,
        state: {
          init: () => ({ query: '', activeIndex: 0, matches: [] }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(searchPluginKey) as { query: string; activeIndex: number } | undefined;
            if (meta) {
              const matches = findMatchesInDoc(newState.doc, meta.query);
              const activeIndex = matches.length ? ((meta.activeIndex % matches.length) + matches.length) % matches.length : 0;
              return { query: meta.query, activeIndex, matches };
            }
            if (tr.docChanged && prev.query) {
              const matches = findMatchesInDoc(newState.doc, prev.query);
              const activeIndex = matches.length ? Math.min(prev.activeIndex, matches.length - 1) : 0;
              return { query: prev.query, activeIndex, matches };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const s = searchPluginKey.getState(state);
            if (!s || !s.matches.length) return DecorationSet.empty;
            const decorations = s.matches.map((m, i) =>
              Decoration.inline(m.from, m.to, {
                class: i === s.activeIndex ? 'search-match-active' : 'search-match',
              }),
            );
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});

type HeadingFoldMeta =
  | { type: 'toggle'; pos: number }
  | { type: 'toggleAll'; fold: boolean }
  | { type: 'unfoldPos'; pos: number }
  | { type: 'setIndices'; indices: number[] }
  | { type: 'reset' };

const headingFoldPluginKey = new PluginKey<Set<number>>('sevenNoteHeadingFold');

interface TopBlockInfo {
  pos: number;
  end: number;
  isHeading: boolean;
  level: number;
  foldable: boolean;
}

function inspectTopLevelBlocks(doc: Editor['state']['doc']): TopBlockInfo[] {
  const blocks: TopBlockInfo[] = [];
  doc.forEach((node, offset) => {
    const isHeading = node.type.name === 'heading';
    const level = isHeading ? Number(node.attrs.level) || 1 : 0;
    blocks.push({
      pos: offset,
      end: offset + node.nodeSize,
      isHeading,
      level,
      foldable: false,
    });
  });

  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (!cur.isHeading || cur.level < 1 || cur.level > 5) continue;
    const next = blocks[i + 1];
    if (next && (!next.isHeading || next.level > cur.level)) {
      cur.foldable = true;
    }
  }
  return blocks;
}

function findFoldRangeEnd(blocks: TopBlockInfo[], headingIdx: number): number {
  const level = blocks[headingIdx].level;
  let end = blocks[headingIdx].end;
  for (let i = headingIdx + 1; i < blocks.length; i++) {
    if (blocks[i].isHeading && blocks[i].level <= level) break;
    end = blocks[i].end;
  }
  return end;
}

function unfoldAncestorsOfPos(doc: Editor['state']['doc'], folded: Set<number>, targetPos: number): Set<number> {
  if (folded.size === 0) return folded;
  const blocks = inspectTopLevelBlocks(doc);
  let changed = false;
  const next = new Set(folded);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b.foldable || !next.has(b.pos)) continue;
    const rangeEnd = findFoldRangeEnd(blocks, i);
    if (targetPos >= b.end && targetPos < rangeEnd) {
      next.delete(b.pos);
      changed = true;
    }
  }
  return changed ? next : folded;
}

const HeadingFold = Extension.create({
  name: 'headingFold',
  addProseMirrorPlugins() {
    return [
      new Plugin<Set<number>>({
        key: headingFoldPluginKey,
        state: {
          init: () => new Set<number>(),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(headingFoldPluginKey) as HeadingFoldMeta | undefined;
            if (meta?.type === 'reset') {
              return new Set<number>();
            }

            let next = prev;
            if (tr.docChanged && prev.size > 0) {
              const mapped = new Set<number>();
              for (const oldPos of prev) {
                const res = tr.mapping.mapResult(oldPos, 1);
                if (!res.deleted) {
                  mapped.add(res.pos);
                }
              }
              next = mapped;
            }

            const blocks = inspectTopLevelBlocks(newState.doc);
            const foldablePosSet = new Set(blocks.filter((b) => b.foldable).map((b) => b.pos));

            if (next.size > 0) {
              let pruned = false;
              const valid = new Set<number>();
              for (const p of next) {
                if (foldablePosSet.has(p)) valid.add(p);
                else pruned = true;
              }
              if (pruned) next = valid;
            }

            if (meta?.type === 'toggle') {
              const updated = new Set(next);
              if (updated.has(meta.pos)) {
                updated.delete(meta.pos);
              } else if (foldablePosSet.has(meta.pos)) {
                updated.add(meta.pos);
              }
              return updated;
            }

            if (meta?.type === 'toggleAll') {
              return meta.fold ? new Set(foldablePosSet) : new Set<number>();
            }

            if (meta?.type === 'unfoldPos') {
              return unfoldAncestorsOfPos(newState.doc, next, meta.pos);
            }

            if (meta?.type === 'setIndices') {
              const headingBlocks = blocks.filter((b) => b.isHeading && b.level >= 1 && b.level <= 5);
              const restored = new Set<number>();
              for (const idx of meta.indices) {
                const blk = headingBlocks[idx];
                if (blk && blk.foldable) restored.add(blk.pos);
              }
              return restored;
            }

            // Auto-unfold if the cursor or selection lands inside a folded block (e.g. pressing Enter or arrow keys)
            if (next.size > 0 && (tr.selectionSet || tr.docChanged)) {
              let unfolded = unfoldAncestorsOfPos(newState.doc, next, newState.selection.from);
              if (newState.selection.to !== newState.selection.from) {
                unfolded = unfoldAncestorsOfPos(newState.doc, unfolded, newState.selection.to);
              }
              next = unfolded;
            }

            return next;
          },
        },
        props: {
          decorations(state) {
            const folded = headingFoldPluginKey.getState(state) ?? new Set<number>();
            const blocks = inspectTopLevelBlocks(state.doc);
            if (blocks.length === 0) return DecorationSet.empty;

            const decorations: Decoration[] = [];
            let hiddenUnderLevel: number | null = null;

            for (const blk of blocks) {
              if (hiddenUnderLevel !== null) {
                if (blk.isHeading && blk.level <= hiddenUnderLevel) {
                  hiddenUnderLevel = null;
                } else {
                  decorations.push(
                    Decoration.node(blk.pos, blk.end, {
                      class: 'is-folded-hidden',
                    }),
                  );
                  continue;
                }
              }

              if (!blk.foldable) continue;
              const isFolded = folded.has(blk.pos);

              decorations.push(
                Decoration.node(blk.pos, blk.end, {
                  class: isFolded ? 'is-folded-heading' : 'is-foldable-heading',
                }),
              );

              decorations.push(
                Decoration.widget(
                  blk.pos + 1,
                  (view) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = isFolded ? 'heading-fold-btn is-folded' : 'heading-fold-btn';
                    btn.contentEditable = 'false';
                    btn.setAttribute('aria-label', isFolded ? '展开章节内容' : '折叠章节内容');
                    btn.setAttribute('aria-expanded', isFolded ? 'false' : 'true');
                    btn.title = isFolded
                      ? '点击展开内容（⌥点击展开全部）'
                      : '点击折叠内容（⌥点击折叠全部）';
                    btn.innerHTML = `<svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M2.6 1.5L8.2 5L2.6 8.5Z"/></svg>`;
                    btn.addEventListener('mousedown', (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    });
                    btn.addEventListener('click', (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const headingEl = btn.parentElement;
                      if (!headingEl) return;
                      if (e.altKey) {
                        const tr = view.state.tr.setMeta(headingFoldPluginKey, {
                          type: 'toggleAll',
                          fold: !isFolded,
                        } satisfies HeadingFoldMeta);
                        view.dispatch(tr);
                        return;
                      }
                      const rawPos = view.posAtDOM(headingEl, 0);
                      const $p = view.state.doc.resolve(rawPos);
                      const livePos = $p.depth > 0 ? $p.before(1) : blk.pos;
                      let tr = view.state.tr;

                      // If folding a section that currently contains the cursor, move cursor onto the heading first
                      if (!isFolded) {
                        const curBlocks = inspectTopLevelBlocks(view.state.doc);
                        const hIdx = curBlocks.findIndex((b) => b.pos === livePos);
                        if (hIdx !== -1) {
                          const rangeEnd = findFoldRangeEnd(curBlocks, hIdx);
                          const sel = view.state.selection;
                          if (sel.from >= curBlocks[hIdx].end && sel.from < rangeEnd) {
                            const safePos = Math.max(livePos + 1, curBlocks[hIdx].end - 1);
                            tr = tr.setSelection(TextSelection.near(view.state.doc.resolve(safePos)));
                          }
                        }
                      }

                      tr = tr.setMeta(headingFoldPluginKey, {
                        type: 'toggle',
                        pos: livePos,
                      } satisfies HeadingFoldMeta);
                      view.dispatch(tr);
                    });
                    return btn;
                  },
                  { side: -1, ignoreSelection: true, key: `fold-btn-${blk.pos}-${isFolded ? '1' : '0'}` },
                ),
              );

              if (isFolded) {
                hiddenUnderLevel = blk.level;
                decorations.push(
                  Decoration.widget(
                    blk.end - 1,
                    (view) => {
                      const pill = document.createElement('span');
                      pill.className = 'heading-fold-pill';
                      pill.contentEditable = 'false';
                      pill.textContent = '···';
                      pill.title = '点击展开已折叠内容';
                      pill.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      });
                      pill.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const headingEl = pill.parentElement;
                        if (!headingEl) return;
                        const rawPos = view.posAtDOM(headingEl, 0);
                        const $p = view.state.doc.resolve(rawPos);
                        const livePos = $p.depth > 0 ? $p.before(1) : blk.pos;
                        const tr = view.state.tr.setMeta(headingFoldPluginKey, {
                          type: 'toggle',
                          pos: livePos,
                        } satisfies HeadingFoldMeta);
                        view.dispatch(tr);
                      });
                      return pill;
                    },
                    { side: 1, ignoreSelection: true, key: `fold-pill-${blk.pos}` },
                  ),
                );
              }
            }

            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});

function escapeAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function resolveDisplayImageSrc(rawSrc: string, baseDir: string | null, remoteHostId: string | null): string {
  if (!rawSrc) return '';
  if (/^(https?:|data:|blob:|localimg:|remoteimg:)/i.test(rawSrc)) return rawSrc;
  const decoded = (() => {
    try {
      return decodeURIComponent(rawSrc);
    } catch {
      return rawSrc;
    }
  })();

  let absPath = decoded;
  if (!decoded.startsWith('/')) {
    if (!baseDir) return rawSrc;
    const parts = `${baseDir}/${decoded}`.split('/');
    const stack: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') stack.pop();
      else stack.push(part);
    }
    absPath = `/${stack.join('/')}`;
  }
  if (remoteHostId) {
    return `remoteimg://file?host=${encodeURIComponent(remoteHostId)}&path=${encodeURIComponent(absPath)}`;
  }
  return `localimg://file?path=${encodeURIComponent(absPath)}`;
}

let activeImageBaseDir: string | null = null;
let activeRemoteHostId: string | null = null;

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const RESIZE_DIRS: ResizeDir[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

/** Gemini-style 8-direction resizable image node with lossless Markdown/HTML width persistence */
const GeminiImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute('width') || el.style.width;
          const num = raw ? parseInt(raw, 10) : NaN;
          return Number.isFinite(num) && num > 0 ? num : null;
        },
        renderHTML: (attrs) => (attrs.width ? { width: String(attrs.width) } : {}),
      },
      height: {
        default: null,
        renderHTML: () => ({}),
      },
    };
  },

  renderMarkdown: (node) => {
    const src = String(node.attrs?.src ?? '');
    const alt = String(node.attrs?.alt ?? '');
    const title = String(node.attrs?.title ?? '');
    const width = Number(node.attrs?.width);

    if (Number.isFinite(width) && width > 0) {
      const altPart = alt ? ` alt="${escapeAttr(alt)}"` : '';
      const titlePart = title ? ` title="${escapeAttr(title)}"` : '';
      return `<img src="${escapeAttr(src)}"${altPart}${titlePart} width="${Math.round(width)}" />`;
    }
    return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'image-node';

      const frame = document.createElement('div');
      frame.className = 'image-frame';

      const img = document.createElement('img');
      img.draggable = false;

      const badge = document.createElement('span');
      badge.className = 'image-size-badge';

      const applyAttrs = (n: typeof node) => {
        const rawSrc = String(n.attrs.src ?? '');
        const resolved = resolveDisplayImageSrc(rawSrc, activeImageBaseDir, activeRemoteHostId);
        if (img.getAttribute('src') !== resolved) img.src = resolved;
        if (n.attrs.alt) img.alt = String(n.attrs.alt);
        else img.removeAttribute('alt');
        if (n.attrs.title) img.title = String(n.attrs.title);
        else img.removeAttribute('title');

        const w = Number(n.attrs.width);
        img.style.width = Number.isFinite(w) && w > 0 ? `${Math.round(w)}px` : '';
      };

      applyAttrs(node);

      const commitWidth = (width: number | null) => {
        if (typeof getPos !== 'function') return;
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor.chain().setNodeSelection(pos).updateAttributes(this.name, { width }).run();
      };

      const startDrag = (dir: ResizeDir, event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();

        const rect = img.getBoundingClientRect();
        const startX = event.clientX;
        const startY = event.clientY;
        const startWidth = rect.width || img.naturalWidth || 200;
        const startHeight = rect.height || img.naturalHeight || 200;
        const ratio = startWidth / Math.max(1, startHeight);
        const containerWidth = dom.clientWidth || 720;
        let currentWidth = Math.round(startWidth);

        const updateBadge = (w: number) => {
          badge.textContent = `${w} × ${Math.round(w / ratio)}`;
        };

        frame.classList.add('is-resizing');
        updateBadge(currentWidth);

        const onMove = (moveEvent: MouseEvent) => {
          const dx = moveEvent.clientX - startX;
          const dy = moveEvent.clientY - startY;

          let nextWidth = startWidth;
          if (dir === 'e') {
            nextWidth = startWidth + dx;
          } else if (dir === 'w') {
            nextWidth = startWidth - dx;
          } else if (dir === 's') {
            nextWidth = (startHeight + dy) * ratio;
          } else if (dir === 'n') {
            nextWidth = (startHeight - dy) * ratio;
          } else {
            const sx = dir.includes('e') ? 1 : -1;
            const sy = dir.includes('s') ? 1 : -1;
            const byX = startWidth + sx * dx;
            const byY = (startHeight + sy * dy) * ratio;
            nextWidth = Math.abs(dx / startWidth) >= Math.abs(dy / startHeight) ? byX : byY;
          }

          currentWidth = Math.round(Math.min(containerWidth, Math.max(80, nextWidth)));
          img.style.width = `${currentWidth}px`;
          updateBadge(currentWidth);
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          frame.classList.remove('is-resizing');
          commitWidth(currentWidth);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      };

      const resetWidth = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        img.style.width = '';
        commitWidth(null);
      };

      frame.append(img, badge);

      for (const dir of RESIZE_DIRS) {
        const handle = document.createElement('div');
        handle.className = `image-handle image-handle-${dir}`;
        handle.title = '拖动缩放（双击还原）';
        handle.addEventListener('mousedown', (e) => startDrag(dir, e));
        handle.addEventListener('dblclick', resetWidth);
        frame.appendChild(handle);
      }

      dom.appendChild(frame);

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false;
          applyAttrs(updatedNode);
          return true;
        },
        selectNode() {
          frame.classList.add('is-selected');
        },
        deselectNode() {
          frame.classList.remove('is-selected');
        },
        stopEvent(event) {
          const target = event.target as HTMLElement | null;
          return Boolean(target?.closest('.image-handle'));
        },
        ignoreMutation() {
          return true;
        },
      };
    };
  },
});

function findBalancedHtmlClose(src: string, openLen: number, tagName: string): number {
  const re = new RegExp(`\\\\[\\s\\S]|\`+|</?${tagName}(?:\\s[^>]*)?>`, 'gi');
  re.lastIndex = openLen;
  let depth = 1;
  let match = re.exec(src);
  while (match) {
    const tok = match[0];
    if (tok.startsWith('`')) {
      const codeSpan = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/.exec(src.slice(match.index));
      if (codeSpan) re.lastIndex = match.index + codeSpan[0].length;
    } else if (!tok.startsWith('\\')) {
      if (tok.toLowerCase().startsWith(`</${tagName}`)) {
        depth--;
        if (depth === 0) return match.index;
      } else {
        depth++;
      }
    }
    match = re.exec(src);
  }
  return -1;
}

/** Inline text color mark with lossless <span style="color: ..."> Markdown round-trip */
const TextColor = Mark.create({
  name: 'textColor',

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => el.style.color || null,
        renderHTML: (attrs) => (attrs.color ? { style: `color: ${attrs.color}` } : {}),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[style]',
        getAttrs: (el) => {
          const color = (el as HTMLElement).style.color;
          return color ? { color } : false;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0];
  },

  parseMarkdown(token, helpers) {
    return helpers.applyMark(this.name, helpers.parseInline(token.tokens || []), {
      color: (token as { color?: string }).color || null,
    });
  },

  renderMarkdown(node, helpers) {
    const color = node.attrs?.color as string | undefined;
    const inner = helpers.renderChildren(node);
    return color ? `<span style="color: ${escapeAttr(color)}">${inner}</span>` : inner;
  },

  markdownTokenizer: {
    name: 'textColor',
    level: 'inline',
    start(src) {
      return src.search(/<span\s+style=["'][^"']*color\s*:/i);
    },
    tokenize(src, _tokens, lexer) {
      const open = /^<span\s+style=["']\s*color\s*:\s*([^;"']+)\s*;?\s*["']>/i.exec(src);
      if (!open) return;
      const closeIdx = findBalancedHtmlClose(src, open[0].length, 'span');
      if (closeIdx === -1) return;
      const text = src.slice(open[0].length, closeIdx);
      if (!text) return;
      const closeTagLen = '</span>'.length;
      return {
        type: 'textColor',
        raw: src.slice(0, closeIdx + closeTagLen),
        color: open[1].trim(),
        text,
        tokens: lexer.inlineTokens(text),
      };
    },
  },
});

/** Inline background highlight mark with lossless <mark style="background-color: ..."> Markdown round-trip */
const TextHighlight = Mark.create({
  name: 'textHighlight',

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => el.style.backgroundColor || null,
        renderHTML: (attrs) => (attrs.color ? { style: `background-color: ${attrs.color}` } : {}),
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'mark',
        getAttrs: (el) => ({
          color: (el as HTMLElement).style.backgroundColor || 'rgba(251, 188, 4, 0.28)',
        }),
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', HTMLAttributes, 0];
  },

  parseMarkdown(token, helpers) {
    return helpers.applyMark(this.name, helpers.parseInline(token.tokens || []), {
      color: (token as { color?: string }).color || 'rgba(251, 188, 4, 0.28)',
    });
  },

  renderMarkdown(node, helpers) {
    const color = node.attrs?.color as string | undefined;
    const inner = helpers.renderChildren(node);
    return color ? `<mark style="background-color: ${escapeAttr(color)}">${inner}</mark>` : inner;
  },

  markdownTokenizer: {
    name: 'textHighlight',
    level: 'inline',
    start(src) {
      return src.search(/<mark(?:\s|>)/i);
    },
    tokenize(src, _tokens, lexer) {
      const open = /^<mark(?:\s+style=["']\s*background-color\s*:\s*([^;"']+)\s*;?\s*["'])?>/i.exec(src);
      if (!open) return;
      const closeIdx = findBalancedHtmlClose(src, open[0].length, 'mark');
      if (closeIdx === -1) return;
      const text = src.slice(open[0].length, closeIdx);
      if (!text) return;
      const closeTagLen = '</mark>'.length;
      return {
        type: 'textHighlight',
        raw: src.slice(0, closeIdx + closeTagLen),
        color: open[1]?.trim() || 'rgba(251, 188, 4, 0.28)',
        text,
        tokens: lexer.inlineTokens(text),
      };
    },
  },
});

/** TaskItem that seamlessly converts `- ` bullet items into checkboxes when typing `[ ] `, `[] `, or `[x] ` */
const GeminiTaskItem = TaskItem.extend({
  addInputRules() {
    return [
      new InputRule({
        find: /^\s*\[([ xX]?)\]\s$/,
        handler: ({ state, range, match, chain }) => {
          if (state.selection.$from.parent.type.name === 'codeBlock') return null;
          if (this.editor.isActive('taskItem')) return null;

          const checked = match[1]?.toLowerCase() === 'x';
          const c = chain().deleteRange(range);
          if (this.editor.isActive('bulletList')) {
            c.liftListItem('listItem');
          }
          c.toggleTaskList().updateAttributes('taskItem', { checked }).run();
        },
      }),
    ];
  },
});

function looksLikeMarkdown(text: string): boolean {
  if (text.length < 2) return false;
  return /(^#{1,6}\s|^>\s|^[-*+]\s|^\d+\.\s|^```|\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|^\|.+\||\$[^\s$][^$\n]*\$|\$\$|\\\(.*\\\)|\\\[[\s\S]*\\\]|^\s*<(?:h[1-6]|div|p|details|center|table|figure|img|a)\b)/m.test(text);
}

/**
 * Escapes unescaped `|` inside inline `$...$` math spans on GFM table lines so
 * Marked doesn't split `$P(y | x)$` across two table columns on import/paste.
 */
function preprocessMarkdownTables(md: string): string {
  if (!md || !md.includes('|') || !md.includes('$')) return md;
  const lines = md.split('\n');
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line.includes('|') || !line.includes('$')) continue;
    // Skip separator rows like | :--- | ---: |
    if (/^\s*\|?[\s:|-]+\|?\s*$/.test(line)) continue;
    lines[i] = line.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, (full, body: string) => {
      if (!body.includes('|')) return full;
      const escaped = body.replace(/(?<!\\)\|/g, '\\|');
      return `$${escaped}$`;
    });
  }
  return lines.join('\n');
}

/** Custom Table with ergonomic exit shortcuts (⌘Enter & ↓ at bottom of doc) */
const GeminiTable = Table.extend({
  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      'Mod-Enter': () => {
        if (!this.editor.isActive('table')) return false;
        const { state, view } = this.editor;
        const $from = state.selection.$from;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === 'table') {
            const afterTablePos = $from.after(d);
            const nextNode = state.doc.nodeAt(afterTablePos);
            const tr = state.tr;
            if (!nextNode || nextNode.type.name !== 'paragraph') {
              const p = state.schema.nodes.paragraph.create();
              tr.insert(afterTablePos, p);
            }
            tr.setSelection(TextSelection.near(tr.doc.resolve(afterTablePos + 1)));
            view.dispatch(tr.scrollIntoView());
            return true;
          }
        }
        return false;
      },
      ArrowDown: () => {
        if (!this.editor.isActive('table')) return false;
        const { state, view } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const $from = selection.$from;
        let tableDepth = -1;
        let rowDepth = -1;
        for (let d = $from.depth; d > 0; d--) {
          const name = $from.node(d).type.name;
          if (rowDepth === -1 && name === 'tableRow') rowDepth = d;
          if (name === 'table') {
            tableDepth = d;
            break;
          }
        }
        if (tableDepth === -1 || rowDepth === -1) return false;
        const tableNode = $from.node(tableDepth);
        const rowIndex = $from.index(tableDepth);
        const isLastRow = rowIndex === tableNode.childCount - 1;
        const afterTablePos = $from.after(tableDepth);
        const isTableLastInDoc = afterTablePos >= state.doc.content.size;
        // Only intervene when at the end of the last paragraph in the last row AND table is last in doc
        if (!isLastRow || !isTableLastInDoc) return false;
        const cellDepth = rowDepth + 1;
        const cellNode = $from.node(cellDepth);
        const isLastBlockInCell = $from.index(cellDepth) === cellNode.childCount - 1;
        const atEndOfBlock = $from.parentOffset === $from.parent.content.size;
        if (!isLastBlockInCell || !atEndOfBlock) return false;

        const p = state.schema.nodes.paragraph.create();
        const tr = state.tr.insert(afterTablePos, p);
        tr.setSelection(TextSelection.near(tr.doc.resolve(afterTablePos + 1)));
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\u2000-\u206f\u2e00-\u2e7f\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~。，、；：？！「」『』（）《》【】]/g, '')
    .replace(/\s+/g, '-');
}

export interface MarkdownEditorOptions {
  element: HTMLElement;
  onUpdate: () => void;
  onSelectionUpdate: () => void;
  onOpenLink: (url: string) => void;
}

export class MarkdownEditor {
  readonly editor: Editor;
  private suppressUpdate = false;

  constructor(opts: MarkdownEditorOptions) {
    setHtmlRuntimeContext({
      resolveMediaSrc: (rawSrc) => resolveDisplayImageSrc(rawSrc, activeImageBaseDir, activeRemoteHostId),
      onOpenLink: (href) => opts.onOpenLink(href),
    });

    // Track Cmd/Ctrl modifier so hovering any link shows pointer affordance
    const syncModKey = (pressed: boolean) => {
      document.body.classList.toggle('is-mod-key', pressed);
    };
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Meta' || e.key === 'Control') syncModKey(true);
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Meta' || e.key === 'Control') syncModKey(false);
    });
    window.addEventListener('blur', () => syncModKey(false));

    this.editor = new Editor({
      element: opts.element,
      extensions: [
        StarterKit.configure({
          codeBlock: false,
          link: {
            openOnClick: false,
            autolink: true,
            markdownLinks: true,
            isAllowedUri: (url) => {
              const cleaned = (url || '').replace(/[\u0000-\u001f\u007f\s]+/g, '').toLowerCase();
              if (!cleaned) return false;
              if (cleaned.startsWith('javascript:') || cleaned.startsWith('vbscript:') || cleaned.startsWith('data:')) {
                return false;
              }
              return true;
            },
          },
        }),
        GeminiCodeBlock.configure({
          lowlight,
          defaultLanguage: null,
        }),
        TaskList,
        GeminiTaskItem.configure({ nested: true }),
        GeminiTable.configure({
          resizable: true,
          renderWrapper: true,
          handleWidth: 6,
          cellMinWidth: 72,
          lastColumnResizable: true,
        }),
        TableRow,
        TableHeader,
        TableCell,
        GeminiImage.configure({ allowBase64: true }),
        InlineHtmlImage,
        HtmlBlock,
        KbdMark,
        SubscriptMark,
        SuperscriptMark,
        TextColor,
        TextHighlight,
        InlineMath,
        BlockMath,
        Placeholder.configure({
          placeholder: '开始书写，支持 # 标题、- 列表、- [ ] 待办、``` 代码块...',
        }),
        Markdown.configure({
          markedOptions: { gfm: true, breaks: false },
        }),
        SearchHighlight,
        HeadingFold,
      ],
      content: '',
      contentType: 'markdown',
      editorProps: {
        handleClick: (_view, _pos, event) => {
          const anchor = (event.target as HTMLElement | null)?.closest('a') as HTMLAnchorElement | null;
          if (!anchor) {
            closeLinkPopover();
            return false;
          }
          // Links inside HtmlBlock are already handled directly by HtmlBlock's preview click listener
          if (anchor.closest('.html-block-node')) return false;
          const href = anchor.getAttribute('href');
          if (!href) return false;

          if (event.metaKey || event.ctrlKey) {
            event.preventDefault();
            closeLinkPopover();
            opts.onOpenLink(href);
            return true;
          }

          // Normal single click: keep cursor editable AND pop up a clean 1-click "打开 ↗" link card
          window.setTimeout(() => {
            if (anchor.isConnected) {
              openLinkPopover({
                editor: this.editor,
                anchor,
                href,
                onOpenLink: opts.onOpenLink,
              });
            }
          }, 0);
          return false;
        },
        handleDrop: (view, event) => {
          const files = event.dataTransfer?.files;
          if (!files || files.length === 0) return false;
          const imageFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
          if (imageFiles.length === 0) return false;

          event.preventDefault();
          const dropPos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          for (const file of imageFiles) {
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === 'string') {
                const chain = this.editor.chain().focus();
                if (typeof dropPos === 'number') {
                  chain.setTextSelection(dropPos);
                }
                chain.setImage({ src: reader.result, alt: file.name }).run();
              }
            };
            reader.readAsDataURL(file);
          }
          return true;
        },
        handlePaste: (view, event) => {
          const clipboard = event.clipboardData;
          if (!clipboard) return false;

          // Paste images directly as embedded data URLs
          for (const item of Array.from(clipboard.items)) {
            if (item.type.startsWith('image/')) {
              const file = item.getAsFile();
              if (file) {
                event.preventDefault();
                const reader = new FileReader();
                reader.onload = () => {
                  if (typeof reader.result === 'string') {
                    this.editor.chain().focus().setImage({ src: reader.result }).run();
                  }
                };
                reader.readAsDataURL(file);
                return true;
              }
            }
          }

          // Smart Markdown paste when pasting plain Markdown (or lightly wrapped plain-text HTML without rich formatting/KaTeX) outside code blocks
          const inCodeBlock = view.state.selection.$from.parent.type.name === 'codeBlock';
          const html = clipboard.getData('text/html');
          const text = clipboard.getData('text/plain');
          const hasRichHtml = Boolean(
            html &&
              /<(?:strong|b|em|i|u|s|h[1-6]|ul|ol|li|table|a\s|img\s|pre|blockquote|mark|math)\b|class=["'][^"']*katex|data-type=["'](?:inline|block)-math/i.test(
                html,
              ),
          );
          if (!inCodeBlock && !hasRichHtml && text && looksLikeMarkdown(text)) {
            event.preventDefault();
            this.editor.commands.insertContent(preprocessMarkdownTables(text), { contentType: 'markdown' });
            return true;
          }
          return false;
        },
      },
      onUpdate: () => {
        if (!this.suppressUpdate) {
          opts.onUpdate();
        }
      },
      onSelectionUpdate: () => {
        opts.onSelectionUpdate();
      },
    });
  }

  setBaseDir(dir: string | null): void {
    activeImageBaseDir = dir;
    refreshHtmlBlockPreviews(this.editor);
  }

  setRemoteHost(hostId: string | null): void {
    activeRemoteHostId = hostId;
    refreshHtmlBlockPreviews(this.editor);
  }

  getMarkdown(): string {
    return this.editor.getMarkdown().replace(/\u00a0/g, ' ');
  }

  getPlainText(): string {
    const { doc } = this.editor.state;
    return doc.textBetween(0, doc.content.size, '\n', ' ');
  }

  getDocJSON(): Record<string, unknown> {
    return this.editor.getJSON() as Record<string, unknown>;
  }

  /** Returns clean print-ready HTML from the rendered editor DOM (strips UI chrome, converts controls to static SVG/text). */
  getExportHTML(): string {
    const clone = this.editor.view.dom.cloneNode(true) as HTMLElement;

    // Strip interactive handles, size badges, copy buttons, fold controls, HTML edit chrome, table resize handles, and search highlights
    clone.querySelectorAll('.image-handle, .image-size-badge, .code-copy-btn, .heading-fold-btn, .heading-fold-pill, .html-block-badge, .html-block-editor, .column-resize-handle').forEach((el) => el.remove());
    clone.querySelectorAll('.selectedCell').forEach((el) => el.classList.remove('selectedCell'));
    clone.querySelectorAll<HTMLElement>('.html-block-preview-wrap').forEach((el) => {
      el.classList.remove('hidden');
    });
    clone.querySelectorAll('.search-match, .search-match-active').forEach((el) => {
      el.classList.remove('search-match', 'search-match-active');
    });
    clone.querySelectorAll('.is-folded-hidden, .is-folded-heading, .is-foldable-heading').forEach((el) => {
      el.classList.remove('is-folded-hidden', 'is-folded-heading', 'is-foldable-heading');
    });
    clone.querySelectorAll('.is-selected, .is-resizing').forEach((el) => {
      el.classList.remove('is-selected', 'is-resizing');
    });

    // Replace code language <select> with clean static text (hide header if plaintext)
    clone.querySelectorAll<HTMLElement>('.code-card').forEach((card) => {
      const header = card.querySelector('.code-card-header');
      const lang = (card.dataset.lang || '').trim();
      if (!header) return;
      if (!lang || lang === 'plaintext') {
        header.remove();
      } else {
        header.innerHTML = '';
        const span = document.createElement('span');
        span.textContent = lang;
        header.appendChild(span);
      }
    });

    // Replace interactive checkboxes with crisp vector SVGs for reliable PDF rendering
    clone.querySelectorAll<HTMLLIElement>('ul[data-type="taskList"] li').forEach((li) => {
      const label = li.querySelector(':scope > label');
      if (!label) return;
      const checked = li.getAttribute('data-checked') === 'true';
      label.innerHTML = checked
        ? `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect width="16" height="16" rx="4" fill="var(--pdf-accent, #4B2546)"/><path d="M4.2 8.2L6.8 10.8L11.8 5.4" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`
        : `<svg width="14" height="14" viewBox="0 0 16 16" fill="none"><rect x="1" y="1" width="14" height="14" rx="3.5" stroke="#5F6368" stroke-width="1.5"/></svg>`;
    });

    // Promote leading <th> rows into <thead> and unwrap .tableWrapper so WebKit repeats headers and avoids row splits across PDF pages
    clone.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
      if (!table.querySelector('thead')) {
        const tbody = table.querySelector('tbody');
        if (tbody) {
          const headerRows: HTMLTableRowElement[] = [];
          for (const row of Array.from(tbody.children)) {
            if (row instanceof HTMLTableRowElement && row.querySelector('th') && !row.querySelector('td')) {
              headerRows.push(row);
            } else {
              break;
            }
          }
          if (headerRows.length > 0) {
            const thead = document.createElement('thead');
            for (const row of headerRows) {
              thead.appendChild(row);
            }
            table.insertBefore(thead, tbody);
          }
        }
      }
      const wrapper = table.parentElement;
      if (wrapper && wrapper.classList.contains('tableWrapper')) {
        wrapper.replaceWith(table);
      }
    });

    return clone.innerHTML;
  }

  setMarkdown(markdown: string): void {
    closeMathPopover();
    closeLinkPopover();
    this.suppressUpdate = true;
    try {
      this.editor.commands.setContent(preprocessMarkdownTables(markdown || ''), {
        contentType: 'markdown',
        emitUpdate: false,
      });
      const tr = this.editor.state.tr.setMeta(headingFoldPluginKey, { type: 'reset' } satisfies HeadingFoldMeta);
      this.editor.view.dispatch(tr);
    } finally {
      this.suppressUpdate = false;
    }
  }

  getFoldedHeadingIndices(): number[] {
    const folded = headingFoldPluginKey.getState(this.editor.state);
    if (!folded || folded.size === 0) return [];
    const headingBlocks = inspectTopLevelBlocks(this.editor.state.doc).filter(
      (b) => b.isHeading && b.level >= 1 && b.level <= 5,
    );
    const indices: number[] = [];
    headingBlocks.forEach((b, idx) => {
      if (folded.has(b.pos)) indices.push(idx);
    });
    return indices;
  }

  setFoldedHeadingIndices(indices: number[]): void {
    const tr = this.editor.state.tr.setMeta(headingFoldPluginKey, {
      type: 'setIndices',
      indices,
    } satisfies HeadingFoldMeta);
    this.editor.view.dispatch(tr);
  }

  focus(): void {
    this.editor.commands.focus();
  }

  extractOutline(): OutlineItem[] {
    const items: OutlineItem[] = [];
    this.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        const text = node.textContent.trim();
        if (text) {
          items.push({
            id: `h-${pos}`,
            level: Number(node.attrs.level) || 1,
            text,
            pos,
          });
        }
      }
    });
    return items;
  }

  scrollToPos(pos: number): void {
    const clamped = Math.min(Math.max(1, pos + 1), this.editor.state.doc.content.size);
    const unfoldTr = this.editor.state.tr.setMeta(headingFoldPluginKey, {
      type: 'unfoldPos',
      pos,
    } satisfies HeadingFoldMeta);
    this.editor.view.dispatch(unfoldTr);
    this.editor.chain().focus().setTextSelection(clamped).run();
    const domAt = this.editor.view.domAtPos(clamped);
    const el = domAt.node instanceof HTMLElement ? domAt.node : domAt.node.parentElement;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  scrollToHeadingAnchor(rawHash: string): boolean {
    const raw = rawHash.replace(/^#/, '');
    if (!raw) return false;
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }
    const targetNorm = decoded.trim().toLowerCase();
    const targetSlug = slugifyHeading(decoded);

    const outline = this.extractOutline();
    const exact = outline.find(
      (item) =>
        item.text.trim().toLowerCase() === targetNorm ||
        slugifyHeading(item.text) === targetSlug,
    );
    if (exact) {
      this.scrollToPos(exact.pos);
      return true;
    }

    // Also search HTML block headings / elements with matching id or text
    const htmlMatch = this.editor.view.dom.querySelector<HTMLElement>(
      `[id="${CSS.escape(decoded)}"], [id="${CSS.escape(targetSlug)}"]`,
    );
    if (htmlMatch) {
      htmlMatch.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return true;
    }
    return false;
  }

  setSearch(query: string, activeIndex: number): { total: number; current: number } {
    const tr = this.editor.state.tr.setMeta(searchPluginKey, { query, activeIndex });
    this.editor.view.dispatch(tr);
    const state = searchPluginKey.getState(this.editor.state);
    if (!state || !state.matches.length) {
      return { total: 0, current: 0 };
    }
    const target = state.matches[state.activeIndex];
    if (target) {
      const unfoldTr = this.editor.state.tr.setMeta(headingFoldPluginKey, {
        type: 'unfoldPos',
        pos: target.from,
      } satisfies HeadingFoldMeta);
      this.editor.view.dispatch(unfoldTr);
      const domAt = this.editor.view.domAtPos(target.from);
      const el = domAt.node instanceof HTMLElement ? domAt.node : domAt.node.parentElement;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return { total: state.matches.length, current: state.activeIndex + 1 };
  }

  isInTable(): boolean {
    return this.editor.isActive('table');
  }

  getActiveColumnAlign(): 'left' | 'center' | 'right' | null {
    if (!this.editor.isActive('table')) return null;
    const cellAttrs = this.editor.getAttributes('tableCell');
    const hdrAttrs = this.editor.getAttributes('tableHeader');
    const raw = (cellAttrs.align || hdrAttrs.align || null) as string | null;
    if (raw === 'left' || raw === 'center' || raw === 'right') return raw;
    return null;
  }

  hasResizedColumns(): boolean {
    if (!this.editor.isActive('table')) return false;
    const { $from } = this.editor.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d);
      if (node.type.name === 'table') {
        let resized = false;
        node.descendants((child) => {
          if (resized) return false;
          if ((child.type.name === 'tableCell' || child.type.name === 'tableHeader') && Array.isArray(child.attrs.colwidth) && child.attrs.colwidth.some((w: unknown) => typeof w === 'number' && w > 0)) {
            resized = true;
            return false;
          }
          return true;
        });
        return resized;
      }
    }
    return false;
  }

  ensureTrailingParagraphIfEndingWithTable(): void {
    const { state, view } = this.editor;
    const last = state.doc.lastChild;
    if (last && last.type.name === 'table') {
      const endPos = state.doc.content.size;
      const p = state.schema.nodes.paragraph.create();
      const tr = state.tr.insert(endPos, p);
      tr.setSelection(TextSelection.near(tr.doc.resolve(endPos + 1)));
      view.dispatch(tr);
      view.focus();
    } else {
      this.focus();
    }
  }

  insertTable(): void {
    this.editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  }

  setColumnAlign(align: 'left' | 'center' | 'right'): void {
    const { state, view } = this.editor;
    const { selection } = state;
    const $from = selection.$from;
    let tableDepth = -1;
    let cellDepth = -1;
    for (let d = $from.depth; d > 0; d--) {
      const name = $from.node(d).type.name;
      if (cellDepth === -1 && (name === 'tableCell' || name === 'tableHeader')) cellDepth = d;
      if (name === 'table') {
        tableDepth = d;
        break;
      }
    }
    if (tableDepth === -1 || cellDepth === -1) return;

    const tableNode = $from.node(tableDepth);
    const tableStart = $from.start(tableDepth);
    const map = TableMap.get(tableNode);
    const colIndices = new Set<number>();

    if (selection instanceof CellSelection) {
      selection.forEachCell((_cell, pos) => {
        const rect = map.findCell(pos - tableStart);
        for (let c = rect.left; c < rect.right; c++) colIndices.add(c);
      });
    } else {
      const cellPos = $from.before(cellDepth);
      const rect = map.findCell(cellPos - tableStart);
      for (let c = rect.left; c < rect.right; c++) colIndices.add(c);
    }

    const tr = state.tr;
    const visited = new Set<number>();
    for (let row = 0; row < map.height; row++) {
      for (const col of colIndices) {
        const relPos = map.map[row * map.width + col];
        if (visited.has(relPos)) continue;
        visited.add(relPos);
        const absPos = tableStart + relPos;
        const cell = tr.doc.nodeAt(absPos);
        if (!cell) continue;
        tr.setNodeMarkup(absPos, undefined, { ...cell.attrs, align });
      }
    }
    view.dispatch(tr);
    this.editor.commands.focus();
  }

  resetTableColumnWidths(): void {
    const { state, view } = this.editor;
    const { $from } = state.selection;
    let tableDepth = -1;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === 'table') {
        tableDepth = d;
        break;
      }
    }
    if (tableDepth === -1) return;
    const tableNode = $from.node(tableDepth);
    const tableStart = $from.start(tableDepth);
    const tr = state.tr;
    tableNode.descendants((node, offset) => {
      if ((node.type.name === 'tableCell' || node.type.name === 'tableHeader') && node.attrs.colwidth) {
        tr.setNodeMarkup(tableStart + offset, undefined, { ...node.attrs, colwidth: null });
      }
      return true;
    });
    if (tr.docChanged) {
      view.dispatch(tr);
    }
    this.editor.commands.focus();
  }

  runTableCommand(cmd: string): void {
    const chain = this.editor.chain().focus();
    switch (cmd) {
      case 'addRowBefore':
        chain.addRowBefore().run();
        break;
      case 'addRowAfter':
        chain.addRowAfter().run();
        break;
      case 'addColumnBefore':
        chain.addColumnBefore().run();
        break;
      case 'addColumnAfter':
        chain.addColumnAfter().run();
        break;
      case 'alignLeft':
        this.setColumnAlign('left');
        break;
      case 'alignCenter':
        this.setColumnAlign('center');
        break;
      case 'alignRight':
        this.setColumnAlign('right');
        break;
      case 'resetWidths':
        this.resetTableColumnWidths();
        break;
      case 'deleteRow':
        chain.deleteRow().run();
        break;
      case 'deleteColumn':
        chain.deleteColumn().run();
        break;
      case 'deleteTable':
        chain.deleteTable().run();
        break;
    }
  }

  toggleBold(): void {
    this.editor.chain().focus().toggleBold().run();
  }

  toggleItalic(): void {
    this.editor.chain().focus().toggleItalic().run();
  }

  toggleUnderline(): void {
    this.editor.chain().focus().toggleUnderline().run();
  }

  toggleStrike(): void {
    this.editor.chain().focus().toggleStrike().run();
  }

  toggleTaskList(): void {
    this.editor.chain().focus().toggleTaskList().run();
  }

  setTextColor(color: string | null): void {
    const chain = this.editor.chain().focus();
    if (color) {
      chain.setMark('textColor', { color }).run();
    } else {
      chain.unsetMark('textColor').run();
    }
  }

  setHighlight(color: string | null): void {
    const chain = this.editor.chain().focus();
    if (color) {
      chain.setMark('textHighlight', { color }).run();
    } else {
      chain.unsetMark('textHighlight').run();
    }
  }

  clearFormatting(): void {
    this.editor.chain().focus().unsetAllMarks().run();
  }

  getFormattingState(): FormattingState {
    return {
      bold: this.editor.isActive('bold'),
      italic: this.editor.isActive('italic'),
      underline: this.editor.isActive('underline'),
      strike: this.editor.isActive('strike'),
      textColor: (this.editor.getAttributes('textColor').color as string) || null,
      highlight: (this.editor.getAttributes('textHighlight').color as string) || null,
    };
  }

  /** Capture inline formatting marks and block heading level at the current cursor or selection. */
  captureFormat(): CopiedFormat {
    const { state } = this.editor;
    const { selection, doc } = state;
    const { from, to, empty, $from } = selection;

    let marks = state.storedMarks || $from.marks();
    if (!empty) {
      let found: typeof marks | null = null;
      doc.nodesBetween(from, to, (node) => {
        if (found) return false;
        if (node.isText) {
          found = node.marks;
          return false;
        }
        return true;
      });
      if (found) marks = found;
    } else if (!state.storedMarks && marks.length === 0 && $from.parentOffset === 0 && $from.parent.content.size > 0) {
      const nextPos = Math.min(from + 1, doc.content.size);
      const nextMarks = doc.resolve(nextPos).marks();
      if (nextMarks.length > 0) marks = nextMarks;
    }

    const hasMark = (name: string) => marks.some((m) => m.type.name === name);
    const markAttr = (name: string, key: string): string | null => {
      const m = marks.find((item) => item.type.name === name);
      const val = m?.attrs?.[key];
      return typeof val === 'string' && val ? val : null;
    };

    const parent = $from.parent;
    const isHeading = parent.type.name === 'heading';
    const rawLevel = Number(parent.attrs?.level);
    const headingLevel = isHeading && rawLevel >= 1 && rawLevel <= 6
      ? (rawLevel as 1 | 2 | 3 | 4 | 5 | 6)
      : null;

    return {
      bold: hasMark('bold'),
      italic: hasMark('italic'),
      underline: hasMark('underline'),
      strike: hasMark('strike'),
      code: hasMark('code'),
      textColor: markAttr('textColor', 'color'),
      highlight: markAttr('textHighlight', 'color'),
      blockType: isHeading ? 'heading' : 'paragraph',
      headingLevel,
    };
  }

  /** Apply a captured format atomically in a single undoable transaction. */
  applyFormat(fmt: CopiedFormat): boolean {
    const { state, view } = this.editor;
    const { schema, doc, selection } = state;
    const { from, to, empty, $from, $to } = selection;

    if ($from.parent.type.name === 'codeBlock') {
      return false;
    }

    const paintableMarkNames = ['bold', 'italic', 'underline', 'strike', 'code', 'textColor', 'textHighlight'] as const;
    const marksToAdd = [
      fmt.bold && schema.marks.bold ? schema.marks.bold.create() : null,
      fmt.italic && schema.marks.italic ? schema.marks.italic.create() : null,
      fmt.underline && schema.marks.underline ? schema.marks.underline.create() : null,
      fmt.strike && schema.marks.strike ? schema.marks.strike.create() : null,
      fmt.code && schema.marks.code ? schema.marks.code.create() : null,
      fmt.textColor && schema.marks.textColor ? schema.marks.textColor.create({ color: fmt.textColor }) : null,
      fmt.highlight && schema.marks.textHighlight ? schema.marks.textHighlight.create({ color: fmt.highlight }) : null,
    ].filter((m): m is NonNullable<typeof m> => m !== null);

    const tr = state.tr;

    const applyMarksToRange = (start: number, end: number) => {
      if (end <= start) return;
      for (const name of paintableMarkNames) {
        const markType = schema.marks[name];
        if (markType) tr.removeMark(start, end, markType);
      }
      for (const mark of marksToAdd) {
        tr.addMark(start, end, mark);
      }
    };

    const applyBlockStyleAtPos = (nodePos: number, nodeTypeName: string) => {
      if (nodeTypeName !== 'paragraph' && nodeTypeName !== 'heading') return;
      const $pos = tr.doc.resolve(nodePos);
      if (fmt.blockType === 'heading' && fmt.headingLevel && schema.nodes.heading) {
        if ($pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, schema.nodes.heading)) {
          tr.setNodeMarkup(nodePos, schema.nodes.heading, { level: fmt.headingLevel });
        }
      } else if (fmt.blockType === 'paragraph' && nodeTypeName === 'heading' && schema.nodes.paragraph) {
        if ($pos.parent.canReplaceWith($pos.index(), $pos.index() + 1, schema.nodes.paragraph)) {
          tr.setNodeMarkup(nodePos, schema.nodes.paragraph, {});
        }
      }
    };

    if (!empty) {
      const sameBlock = $from.sameParent($to);
      const parentText = $from.parent.textContent.trim();
      const selectedText = doc.textBetween(from, to, '').trim();
      const coversWholeBlock = !sameBlock || (parentText.length > 0 && selectedText === parentText);

      if (coversWholeBlock) {
        const blockPositions: Array<{ pos: number; name: string }> = [];
        doc.nodesBetween(from, to, (node, pos) => {
          if (node.type.name === 'paragraph' || node.type.name === 'heading') {
            blockPositions.push({ pos, name: node.type.name });
            return false;
          }
          return true;
        });
        for (const blk of blockPositions) {
          applyBlockStyleAtPos(blk.pos, blk.name);
        }
      }

      applyMarksToRange(from, to);
    } else {
      const parent = $from.parent;
      if (parent.type.name !== 'paragraph' && parent.type.name !== 'heading') {
        return false;
      }
      const blockPos = $from.before($from.depth);
      const blockStart = $from.start($from.depth);
      const blockEnd = $from.end($from.depth);

      applyBlockStyleAtPos(blockPos, parent.type.name);
      if (blockEnd > blockStart) {
        applyMarksToRange(blockStart, blockEnd);
      } else {
        tr.setStoredMarks(marksToAdd);
      }
    }

    view.dispatch(tr);
    this.editor.commands.focus();
    return true;
  }
}
