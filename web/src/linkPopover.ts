import type { Editor } from '@tiptap/core';

interface LinkPopoverSession {
  el: HTMLDivElement;
  cleanup: () => void;
}

let activeLinkPopover: LinkPopoverSession | null = null;

export function closeLinkPopover(): void {
  if (!activeLinkPopover) return;
  const session = activeLinkPopover;
  activeLinkPopover = null;
  session.cleanup();
  session.el.remove();
}

export interface OpenLinkPopoverOptions {
  editor: Editor;
  anchor: HTMLAnchorElement;
  href: string;
  onOpenLink: (href: string) => void;
}

export function openLinkPopover(opts: OpenLinkPopoverOptions): void {
  closeLinkPopover();

  const pop = document.createElement('div');
  pop.className = 'link-popover';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', '链接操作');

  const viewRow = document.createElement('div');
  viewRow.className = 'link-popover-row';

  const urlSpan = document.createElement('span');
  urlSpan.className = 'link-popover-url';
  urlSpan.textContent = opts.href;
  urlSpan.title = opts.href;

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'link-popover-btn primary';
  openBtn.innerHTML = `<span>打开</span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>`;
  openBtn.title = '打开链接 (也可按住 ⌘ 直接点击)';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'link-popover-btn';
  copyBtn.textContent = '复制';
  copyBtn.title = '复制链接地址';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'link-popover-btn';
  editBtn.textContent = '编辑';
  editBtn.title = '修改或取消链接';

  viewRow.append(urlSpan, openBtn, copyBtn, editBtn);

  const editRow = document.createElement('div');
  editRow.className = 'link-popover-edit hidden';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'link-popover-input';
  input.value = opts.href;
  input.placeholder = '输入网址、相对文件路径或 #锚点…';
  input.spellcheck = false;

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'link-popover-btn primary';
  saveBtn.textContent = '保存';

  const unlinkBtn = document.createElement('button');
  unlinkBtn.type = 'button';
  unlinkBtn.className = 'link-popover-btn danger';
  unlinkBtn.textContent = '取消链接';

  editRow.append(input, saveBtn, unlinkBtn);
  pop.append(viewRow, editRow);
  document.body.appendChild(pop);

  const position = () => {
    if (!opts.anchor.isConnected) {
      closeLinkPopover();
      return;
    }
    const rect = opts.anchor.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const pad = 12;
    let left = rect.left + rect.width / 2 - popRect.width / 2;
    left = Math.max(pad, Math.min(window.innerWidth - popRect.width - pad, left));
    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - pad) {
      top = Math.max(pad, rect.top - popRect.height - 6);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  };
  position();

  openBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const targetHref = input.value.trim() || opts.href;
    closeLinkPopover();
    opts.onOpenLink(targetHref);
  });

  copyBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    navigator.clipboard?.writeText(opts.href).catch(() => {});
    copyBtn.textContent = '已复制';
    window.setTimeout(() => {
      if (copyBtn.isConnected) copyBtn.textContent = '复制';
    }, 1100);
  });

  editBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    viewRow.classList.add('hidden');
    editRow.classList.remove('hidden');
    position();
    input.focus();
    input.select();
  });

  const commitHref = () => {
    const nextHref = input.value.trim();
    closeLinkPopover();
    if (!nextHref) {
      opts.editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      opts.editor.chain().focus().extendMarkRange('link').setLink({ href: nextHref }).run();
    }
  };

  saveBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    commitHref();
  });

  unlinkBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    closeLinkPopover();
    opts.editor.chain().focus().extendMarkRange('link').unsetLink().run();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      commitHref();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeLinkPopover();
      opts.editor.commands.focus();
    }
  });

  const onOutsideMouseDown = (e: MouseEvent) => {
    if (e.target instanceof globalThis.Node && (pop.contains(e.target) || opts.anchor.contains(e.target))) {
      return;
    }
    closeLinkPopover();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      closeLinkPopover();
    }
  };

  const onScrollOrResize = () => position();

  window.setTimeout(() => {
    if (activeLinkPopover?.el === pop) {
      document.addEventListener('mousedown', onOutsideMouseDown, true);
      document.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('resize', onScrollOrResize);
      window.addEventListener('scroll', onScrollOrResize, true);
    }
  }, 0);

  activeLinkPopover = {
    el: pop,
    cleanup: () => {
      document.removeEventListener('mousedown', onOutsideMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    },
  };
}
