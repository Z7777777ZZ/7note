import { type Editor, Mark, Node } from '@tiptap/core';
import { Marked } from 'marked';

export interface HtmlRuntimeContext {
  resolveMediaSrc: (rawSrc: string) => string;
  onOpenLink: (href: string) => void;
}

let htmlRuntime: HtmlRuntimeContext = {
  resolveMediaSrc: (s) => s,
  onOpenLink: () => {},
};

export function setHtmlRuntimeContext(ctx: HtmlRuntimeContext): void {
  htmlRuntime = ctx;
}

const innerMarked = new Marked({ gfm: true, breaks: false });

function escapeAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

const STANDALONE_IMG_RE = /^\s*<img\b[^>]*\/?>\s*$/i;
const PAIRED_BLOCK_TAGS = new Set([
  'div',
  'details',
  'table',
  'figure',
  'center',
  'section',
  'article',
  'header',
  'footer',
  'aside',
  'nav',
  'main',
  'blockquote',
  'dl',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'pre',
  'picture',
  'video',
  'audio',
]);

function findBalancedTagEnd(src: string, openEnd: number, tagName: string): number {
  const re = new RegExp(`<!--([\\s\\S]*?)-->|<\\/?${tagName}(?:\\s[^>]*)?>`, 'gi');
  re.lastIndex = openEnd;
  let depth = 1;
  let match = re.exec(src);
  while (match) {
    const tok = match[0];
    if (!tok.startsWith('<!--')) {
      if (tok.startsWith('</')) {
        depth -= 1;
        if (depth === 0) return match.index + tok.length;
      } else if (!tok.endsWith('/>')) {
        depth += 1;
      }
    }
    match = re.exec(src);
  }
  return -1;
}

const DANGEROUS_TAGS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'applet',
  'base',
  'meta',
  'link',
  'style',
  'form',
]);

function isSafeUrl(raw: string): boolean {
  const cleaned = raw.replace(/[\u0000-\u001f\u007f\s]+/g, '').toLowerCase();
  if (!cleaned) return true;
  if (cleaned.startsWith('javascript:') || cleaned.startsWith('vbscript:')) return false;
  if (cleaned.startsWith('data:') && !cleaned.startsWith('data:image/')) return false;
  return true;
}

/**
 * Sanitizes raw HTML into safe preview DOM while preserving layout/styling attributes
 * (align, style, width, height, details/summary, tables, badges, etc.) and resolving local/remote image URLs.
 */
export function renderSafeHtmlPreview(rawHtml: string): DocumentFragment {
  const tpl = document.createElement('template');

  // If this is a <details> block containing Markdown text inside, render inner Markdown gently
  let prepared = rawHtml;
  const detailsMatch = /^\s*(<details\b[^>]*>)([\s\S]*?)(<\/details>)\s*$/i.exec(rawHtml);
  if (detailsMatch) {
    const [, openTag, inner, closeTag] = detailsMatch;
    const summaryMatch = /^\s*(<summary\b[^>]*>[\s\S]*?<\/summary>)([\s\S]*)$/i.exec(inner);
    if (summaryMatch) {
      const [, summaryHtml, body] = summaryMatch;
      const trimmedBody = body.trim();
      // Only run marked on the body if it looks like markdown rather than pure HTML
      if (trimmedBody && !/^\s*<[a-z][\w-]*[\s>]/i.test(trimmedBody)) {
        const renderedBody = String(innerMarked.parse(trimmedBody));
        prepared = `${openTag}${summaryHtml}<div class="html-details-body">${renderedBody}</div>${closeTag}`;
      }
    }
  }

  tpl.innerHTML = prepared;

  const walk = (root: globalThis.Node) => {
    const children = Array.from(root.childNodes);
    for (const child of children) {
      if (child.nodeType === globalThis.Node.ELEMENT_NODE) {
        const el = child as HTMLElement;
        const tag = el.tagName.toLowerCase();

        if (DANGEROUS_TAGS.has(tag)) {
          el.remove();
          continue;
        }

        // Strip inline event handlers and unsafe URLs
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value;
          if (name.startsWith('on') || name === 'srcdoc') {
            el.removeAttribute(attr.name);
            continue;
          }
          if ((name === 'href' || name === 'src' || name === 'poster' || name === 'xlink:href') && !isSafeUrl(val)) {
            el.removeAttribute(attr.name);
            continue;
          }
        }

        // Map legacy align="center|right|left" to inline text-align so modern WebKit styles consistently
        const align = el.getAttribute('align')?.toLowerCase();
        if (align === 'center' || align === 'right' || align === 'left') {
          el.style.textAlign = align;
        }

        // Resolve local/remote relative media sources
        if (tag === 'img' || tag === 'source' || tag === 'video' || tag === 'audio') {
          const rawSrc = el.getAttribute('src');
          if (rawSrc) {
            el.setAttribute('data-raw-src', rawSrc);
            el.setAttribute('src', htmlRuntime.resolveMediaSrc(rawSrc));
          }
          if (tag === 'video') {
            const rawPoster = el.getAttribute('poster');
            if (rawPoster) {
              el.setAttribute('poster', htmlRuntime.resolveMediaSrc(rawPoster));
            }
          }
          if (tag === 'img') {
            (el as HTMLImageElement).draggable = false;
          }
        }

        // Keep links safe & visually clickable
        if (tag === 'a') {
          const href = el.getAttribute('href');
          if (href) {
            el.title = el.title || href;
          }
        }

        walk(el);
      }
    }
  };

  walk(tpl.content);
  return tpl.content;
}

/**
 * Block-level raw HTML node (e.g. <h1 align="center">..., <div align="center">..., <details>..., <table>...).
 * Renders safe live visual preview by default; click to edit raw HTML inline (Typora-style) with lossless Markdown persistence.
 */
export const HtmlBlock = Node.create({
  name: 'htmlBlock',
  group: 'block',
  atom: true,
  selectable: true,
  markdownTokenName: 'html',

  addAttributes() {
    return {
      html: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-raw-html') || el.innerHTML || '',
        renderHTML: (attrs) => ({ 'data-raw-html': String(attrs.html ?? '') }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="html-block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-type': 'html-block', class: 'html-block-node' }];
  },

  markdownTokenizer: {
    name: 'htmlBlock',
    level: 'block',
    start(src: string) {
      const m = /(?:^|\n)[ ]{0,3}<(?:!--|[a-zA-Z][\w-]*(?:[\s/>]))/.exec(src);
      if (!m) return -1;
      return m.index + (m[0].startsWith('\n') ? 1 : 0);
    },
    tokenize(src: string) {
      // 1. HTML comments <!-- ... -->
      const comment = /^[ ]{0,3}(<!--[\s\S]*?-->)[ \t]*(?:\n+|$)/.exec(src);
      if (comment) {
        return {
          type: 'html',
          block: true,
          raw: comment[0],
          html: comment[1],
        };
      }

      // 2. Paired block HTML containers that may span blank lines (e.g. <details>...</details>, <div align="center">...</div>)
      const open = /^[ ]{0,3}<([a-zA-Z][\w-]*)(?:\s[^>]*)?>/.exec(src);
      if (!open) return undefined;
      const tagName = open[1].toLowerCase();
      if (!PAIRED_BLOCK_TAGS.has(tagName) || open[0].trimEnd().endsWith('/>')) {
        return undefined;
      }

      // Do not steal plain single-line paragraphs with inline <span style="color:..."> or <mark>
      if (tagName === 'p' && !/\b(?:align|style|class|id)\s*=/i.test(open[0])) {
        return undefined;
      }

      const endIdx = findBalancedTagEnd(src, open[0].length, tagName);
      if (endIdx === -1) return undefined;

      // Consume trailing spaces/newlines after closing tag
      const rest = src.slice(endIdx);
      const trailing = /^[ \t]*(?:\n+|$)/.exec(rest);
      if (!trailing) return undefined;

      const fullRaw = src.slice(0, endIdx + trailing[0].length);
      const html = src.slice(0, endIdx).trim();
      if (!html || STANDALONE_IMG_RE.test(html)) return undefined;

      return {
        type: 'html',
        block: true,
        raw: fullRaw,
        html,
      };
    },
  },

  parseMarkdown(token) {
    const raw = String((token as { html?: string; raw?: string; text?: string }).html ?? token.raw ?? token.text ?? '').trim();
    if (!raw) return [];

    // Preserve inline <br> / <br/> (especially inside Markdown table cells!) as real hardBreak nodes
    if (/^<br\s*\/?>$/i.test(raw)) {
      return { type: 'hardBreak' };
    }

    // Let standalone <img ... /> fall through to GeminiImage (8-direction drag-resize)
    if (STANDALONE_IMG_RE.test(raw)) return [];

    // Only capture block-level HTML tokens here (inline HTML is handled by inline extensions)
    const isBlockToken = token.type === 'htmlBlock' || Boolean((token as { block?: boolean }).block);
    if (!isBlockToken) return [];

    // Skip isolated closing tags or lone <hr> so they don't become awkward boxes
    if (/^<\/[a-zA-Z][\w-]*\s*>$/.test(raw)) return [];
    if (/^<hr\s*\/?>$/i.test(raw)) return [];

    return {
      type: 'htmlBlock',
      attrs: { html: raw },
    };
  },

  renderMarkdown(node) {
    return String(node.attrs?.html ?? '').trim();
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'html-block-node';
      dom.dataset.type = 'html-block';
      dom.contentEditable = 'false';

      let currentHtml = String(node.attrs.html ?? '');
      let editing = false;
      let outsideHandler: ((e: MouseEvent) => void) | null = null;

      const previewWrap = document.createElement('div');
      previewWrap.className = 'html-block-preview-wrap';

      const editBadge = document.createElement('button');
      editBadge.type = 'button';
      editBadge.className = 'html-block-badge';
      editBadge.textContent = 'HTML';
      editBadge.title = '点击编辑 HTML 源码';

      const preview = document.createElement('div');
      preview.className = 'html-block-preview';

      previewWrap.append(editBadge, preview);

      const editorWrap = document.createElement('div');
      editorWrap.className = 'html-block-editor hidden';

      const editorHeader = document.createElement('div');
      editorHeader.className = 'html-block-editor-header';

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'html-block-done-btn';
      doneBtn.innerHTML = 'HTML <span aria-hidden="true">✓</span>';
      doneBtn.title = '完成编辑 (⌘Enter)';

      editorHeader.appendChild(doneBtn);

      const textarea = document.createElement('textarea');
      textarea.className = 'html-block-textarea';
      textarea.spellcheck = false;

      editorWrap.append(editorHeader, textarea);
      dom.append(previewWrap, editorWrap);

      const renderPreview = (raw: string) => {
        currentHtml = raw;
        dom.dataset.rawHtml = raw;
        preview.innerHTML = '';
        const trimmed = raw.trim();
        if (!trimmed) {
          const empty = document.createElement('span');
          empty.className = 'html-block-empty';
          empty.textContent = '空 HTML 块（点击编辑）';
          preview.appendChild(empty);
          return;
        }
        if (/^<!--[\s\S]*-->$/.test(trimmed)) {
          const commentEl = document.createElement('div');
          commentEl.className = 'html-block-comment';
          commentEl.textContent = trimmed;
          preview.appendChild(commentEl);
          return;
        }
        preview.appendChild(renderSafeHtmlPreview(trimmed));
      };

      const resizeTextarea = () => {
        textarea.style.height = 'auto';
        textarea.style.height = `${Math.max(44, textarea.scrollHeight)}px`;
      };

      const cleanupOutside = () => {
        if (outsideHandler) {
          document.removeEventListener('mousedown', outsideHandler, true);
          outsideHandler = null;
        }
      };

      const commitEdit = (refocusEditor = false) => {
        if (!editing) return;
        editing = false;
        cleanupOutside();
        const nextVal = textarea.value.trim();
        editorWrap.classList.add('hidden');
        previewWrap.classList.remove('hidden');
        dom.classList.remove('is-editing');

        if (typeof getPos === 'function') {
          const pos = getPos();
          if (typeof pos === 'number') {
            const curNode = editor.state.doc.nodeAt(pos);
            if (curNode && curNode.type.name === this.name) {
              if (!nextVal) {
                editor
                  .chain()
                  .command(({ tr }) => {
                    tr.delete(pos, pos + curNode.nodeSize);
                    return true;
                  })
                  .run();
              } else if (nextVal !== currentHtml) {
                editor
                  .chain()
                  .command(({ tr }) => {
                    tr.setNodeMarkup(pos, undefined, { ...curNode.attrs, html: nextVal });
                    return true;
                  })
                  .run();
                renderPreview(nextVal);
              }
            }
          }
        }
        if (refocusEditor) {
          editor.commands.focus();
        }
      };

      const cancelEdit = () => {
        if (!editing) return;
        editing = false;
        cleanupOutside();
        textarea.value = currentHtml;
        editorWrap.classList.add('hidden');
        previewWrap.classList.remove('hidden');
        dom.classList.remove('is-editing');
        editor.commands.focus();
      };

      const enterEdit = () => {
        if (editing) return;
        editing = true;
        dom.classList.add('is-editing');
        previewWrap.classList.add('hidden');
        editorWrap.classList.remove('hidden');
        textarea.value = currentHtml;
        resizeTextarea();
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);

        outsideHandler = (e: MouseEvent) => {
          if (e.target instanceof globalThis.Node && dom.contains(e.target)) return;
          commitEdit(false);
        };
        window.setTimeout(() => {
          if (editing && outsideHandler) {
            document.addEventListener('mousedown', outsideHandler, true);
          }
        }, 0);
      };

      renderPreview(currentHtml);

      editBadge.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        enterEdit();
      });

      preview.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        // Let <a href="..."> links inside HTML blocks jump immediately!
        const anchor = target?.closest('a[href]');
        if (anchor) {
          e.preventDefault();
          e.stopPropagation();
          const href = anchor.getAttribute('href');
          if (href) htmlRuntime.onOpenLink(href);
          return;
        }
        // Let <details><summary> toggle natively!
        if (target?.closest('summary')) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        enterEdit();
      });

      doneBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        commitEdit(true);
      });

      textarea.addEventListener('input', resizeTextarea);
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          cancelEdit();
        } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.stopPropagation();
          commitEdit(true);
        }
      });

      return {
        dom,
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false;
          const nextHtml = String(updatedNode.attrs.html ?? '');
          if (nextHtml !== currentHtml) {
            renderPreview(nextHtml);
            if (editing) {
              textarea.value = nextHtml;
              resizeTextarea();
            }
          }
          return true;
        },
        selectNode() {
          dom.classList.add('is-selected');
        },
        deselectNode() {
          dom.classList.remove('is-selected');
        },
        destroy() {
          cleanupOutside();
        },
        stopEvent(event) {
          if (editing) return true;
          const target = event.target as HTMLElement | null;
          if (target?.closest('a[href], summary, button')) return true;
          return event.type === 'click';
        },
        ignoreMutation() {
          return true;
        },
      };
    };
  },
});

/** Inline <img ...> node so inline icons/badges inside paragraphs never get dropped by @tiptap/markdown */
export const InlineHtmlImage = Node.create({
  name: 'inlineHtmlImage',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      title: { default: null },
      width: { default: null },
      height: { default: null },
      raw: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'img[src]',
        priority: 40,
        getAttrs: (el) => {
          const img = el as HTMLImageElement;
          // Only match inline images inside text contexts (standalone block images use GeminiImage)
          const parentTag = img.parentElement?.tagName.toLowerCase();
          if (!parentTag || parentTag === 'body' || parentTag === 'div') return false;
          return {
            src: img.getAttribute('src') || '',
            alt: img.getAttribute('alt') || '',
            title: img.getAttribute('title'),
            width: img.getAttribute('width'),
            height: img.getAttribute('height'),
            raw: img.outerHTML,
          };
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const attrs: Record<string, string> = {
      class: 'inline-html-img',
      src: htmlRuntime.resolveMediaSrc(String(HTMLAttributes.src ?? '')),
    };
    if (HTMLAttributes.alt) attrs.alt = String(HTMLAttributes.alt);
    if (HTMLAttributes.title) attrs.title = String(HTMLAttributes.title);
    if (HTMLAttributes.width) attrs.width = String(HTMLAttributes.width);
    if (HTMLAttributes.height) attrs.height = String(HTMLAttributes.height);
    return ['img', attrs];
  },

  markdownTokenizer: {
    name: 'inlineHtmlImage',
    level: 'inline',
    start(src: string) {
      return src.search(/<img\s/i);
    },
    tokenize(src: string) {
      const m = /^<img\b([^>]*)\/?>/i.exec(src);
      if (!m) return undefined;
      const raw = m[0];
      const attrStr = m[1];
      const getAttr = (name: string): string | null => {
        const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
        const am = re.exec(attrStr);
        return am ? (am[1] ?? am[2] ?? am[3] ?? '') : null;
      };
      const srcAttr = getAttr('src');
      if (!srcAttr) return undefined;
      return {
        type: 'inlineHtmlImage',
        raw,
        src: srcAttr,
        alt: getAttr('alt') ?? '',
        title: getAttr('title'),
        width: getAttr('width'),
        height: getAttr('height'),
      };
    },
  },

  parseMarkdown(token) {
    const t = token as {
      src?: string;
      alt?: string;
      title?: string | null;
      width?: string | null;
      height?: string | null;
      raw?: string;
    };
    return {
      type: 'inlineHtmlImage',
      attrs: {
        src: t.src || '',
        alt: t.alt || '',
        title: t.title ?? null,
        width: t.width ?? null,
        height: t.height ?? null,
        raw: t.raw || '',
      },
    };
  },

  renderMarkdown(node) {
    const raw = String(node.attrs?.raw ?? '').trim();
    if (raw) return raw;
    const src = escapeAttr(String(node.attrs?.src ?? ''));
    const alt = node.attrs?.alt ? ` alt="${escapeAttr(String(node.attrs.alt))}"` : '';
    const title = node.attrs?.title ? ` title="${escapeAttr(String(node.attrs.title))}"` : '';
    const width = node.attrs?.width ? ` width="${escapeAttr(String(node.attrs.width))}"` : '';
    const height = node.attrs?.height ? ` height="${escapeAttr(String(node.attrs.height))}"` : '';
    return `<img src="${src}"${alt}${title}${width}${height} />`;
  },

  addNodeView() {
    return ({ node }) => {
      const img = document.createElement('img');
      img.className = 'inline-html-img';
      img.draggable = false;

      const apply = (n: typeof node) => {
        const rawSrc = String(n.attrs.src ?? '');
        img.src = htmlRuntime.resolveMediaSrc(rawSrc);
        if (n.attrs.alt) img.alt = String(n.attrs.alt);
        else img.removeAttribute('alt');
        if (n.attrs.title) img.title = String(n.attrs.title);
        else img.removeAttribute('title');
        if (n.attrs.width) img.setAttribute('width', String(n.attrs.width));
        else img.removeAttribute('width');
        if (n.attrs.height) img.setAttribute('height', String(n.attrs.height));
        else img.removeAttribute('height');
      };
      apply(node);

      return {
        dom: img,
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false;
          apply(updatedNode);
          return true;
        },
        ignoreMutation() {
          return true;
        },
      };
    };
  },
});

function createSimpleHtmlMark(name: string, tag: 'kbd' | 'sub' | 'sup') {
  return Mark.create({
    name,

    parseHTML() {
      return [{ tag }];
    },

    renderHTML({ HTMLAttributes }) {
      return [tag, HTMLAttributes, 0];
    },

    parseMarkdown(token, helpers) {
      return helpers.applyMark(this.name, helpers.parseInline(token.tokens || []));
    },

    renderMarkdown(node, helpers) {
      return `<${tag}>${helpers.renderChildren(node)}</${tag}>`;
    },

    markdownTokenizer: {
      name,
      level: 'inline',
      start(src: string) {
        return src.search(new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'i'));
      },
      tokenize(src: string, _tokens, lexer) {
        const re = new RegExp(`^<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
        const m = re.exec(src);
        if (!m) return undefined;
        return {
          type: name,
          raw: m[0],
          text: m[1],
          tokens: lexer.inlineTokens(m[1]),
        };
      },
    },
  });
}

export const KbdMark = createSimpleHtmlMark('kbd', 'kbd');
export const SubscriptMark = createSimpleHtmlMark('subscript', 'sub');
export const SuperscriptMark = createSimpleHtmlMark('superscript', 'sup');

/** Utility to re-render any HTML block previews (e.g. after active baseDir changes) */
export function refreshHtmlBlockPreviews(editor: Editor): void {
  const root = editor.view.dom;
  root.querySelectorAll<HTMLElement>('.html-block-node').forEach((nodeEl) => {
    const raw = nodeEl.dataset.rawHtml;
    const preview = nodeEl.querySelector<HTMLElement>('.html-block-preview');
    if (raw && preview && !nodeEl.classList.contains('is-editing')) {
      preview.innerHTML = '';
      if (/^<!--[\s\S]*-->$/.test(raw.trim())) {
        const commentEl = document.createElement('div');
        commentEl.className = 'html-block-comment';
        commentEl.textContent = raw.trim();
        preview.appendChild(commentEl);
      } else {
        preview.appendChild(renderSafeHtmlPreview(raw));
      }
    }
  });
}
