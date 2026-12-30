import MarkdownIt, { type Token } from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { mentionIndex, mentionParts, type Mention } from './mentions.js';

const markdown = MarkdownIt({ html: false, linkify: true, breaks: true }).use(footnote);
const escape = markdown.utils.escapeHtml;
const defaultValidate = markdown.validateLink;
markdown.validateLink = url => {
 url = url.trim();
 return !url.startsWith('//') && defaultValidate(url) &&
  (!/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(https?:|mailto:)/i.test(url));
};

// Only literal prose can tag someone. Link labels, destinations, image alt text
// and code must agree between the notification service and the rendered view.
function* prose(tokens: Token[]) {
 for (const block of tokens) {
  if (block.type !== 'inline') continue;
  let inLink = false;
  for (const token of block.children ?? []) {
   if (token.type === 'link_open') inLink = true;
   if (token.type === 'link_close') inLink = false;
   if (!inLink && token.type === 'text' && token.content.includes('@')) yield token;
  }
 }
}

export function commentMentionText(body: string) {
 return Array.from(prose(markdown.parse(body, {})), token => token.content).join('\n');
}

export function commentMentionIds(body: string, people: Mention[]) {
 const ids = new Set<string>();
 if (!body.includes('@')) return ids;
 const text = commentMentionText(body);
 for (const part of mentionParts(text, people)) if (part.userId) ids.add(part.userId);
 return ids;
}

markdown.core.ruler.push('task_lists', state => {
 const blocks = state.tokens;
 let taskIndex = 0;
 for (let i = 2; i < blocks.length; i++) {
  if (blocks[i-2].type !== 'list_item_open' || blocks[i-1].type !== 'paragraph_open') continue;
  const children = blocks[i].children;
  const first = children?.[0];
  if (!children || first?.type !== 'text') continue;
  const withSpace = /^\[[ xX]\][ \t]/.test(first.content);
  const alone = !withSpace && /^\[[ xX]\]$/.test(first.content) &&
   (children.length === 1 || children[1].type === 'softbreak' || children[1].type === 'hardbreak');
  if (!withSpace && !alone) continue;
  blocks[i-2].attrSet('class', 'task-item');
  const checkbox = new state.Token('checkbox', 'input', 0);
  checkbox.content = first.content[1];
  checkbox.meta = { index: taskIndex++, line: blocks[i].map?.[0] ?? -1 };
  first.content = withSpace ? first.content.slice(4) : '';
  children.unshift(checkbox);
 }
});
markdown.renderer.rules.checkbox = (tokens, i, _options, env) => {
 const checked = tokens[i].content === ' ' ? '' : ' checked';
 if (env?.interactiveTasks) {
  const index = tokens[i].meta?.index ?? 0;
  const disabled = env.disabledTasks ? ' disabled' : '';
  return `<input type="checkbox" data-task-index="${index}"${disabled}${checked}> `;
 }
 return '<input type="checkbox" disabled' + checked + '> ';
};

// Extension documents and injected popovers inherit unrelated base URLs.
function resolveDestination(token: Token, attribute: string, portal: unknown) {
 const raw = token.attrGet(attribute);
 if (typeof portal !== 'string' || typeof raw !== 'string' || (attribute === 'href' && raw.startsWith('#'))) return;
 try { token.attrSet(attribute, new URL(raw, portal).href); }
 catch { token.attrSet(attribute, 'about:blank'); }
}

markdown.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
 const link = tokens[i];
 resolveDestination(link, 'href', env?.portal);
 if (!String(link.attrGet('href')).startsWith('#')) {
  link.attrSet('target', '_blank');
  link.attrSet('rel', 'noopener noreferrer nofollow ugc');
 }
 return renderer.renderToken(tokens, i, options);
};
const image = markdown.renderer.rules.image!;
markdown.renderer.rules.image = (tokens, i, options, env, renderer) => {
 if (/^mailto:/i.test(String(tokens[i].attrGet('src') ?? '').trim())) return escape(tokens[i].content);
 resolveDestination(tokens[i], 'src', env?.portal);
 // API authors and notification excerpts must not trigger image requests.
 if (env?.linkImages) {
  const alt = escape(tokens[i].content || 'View image');
  const url = tokens[i].attrGet('src');
  if (typeof url !== 'string' || !url || tokens[i].level > 0) return alt;
  return '<a href="' + escape(url) + '" target="_blank" rel="noopener noreferrer nofollow ugc">' + alt + '</a>';
 }
 tokens[i].attrSet('loading', 'lazy');
 tokens[i].attrSet('referrerpolicy', 'no-referrer');
 return image(tokens, i, options, env, renderer);
};

markdown.renderer.rules.mention_text = (tokens, i) => tokens[i].content;

export type RenderCommentOptions = {
 interactiveTasks?: boolean;
 disabledTasks?: boolean;
};

export function toggleTaskCheckbox(body: string, index: number, checked: boolean): string | null {
 if (!Number.isSafeInteger(index) || index < 0) return null;
 const tokens = markdown.parse(body, {});
 let line = -1;
 for (const block of tokens) {
  if (block.type !== 'inline' || !block.children) continue;
  for (const token of block.children) {
   if (token.type === 'checkbox' && token.meta?.index === index) {
    line = typeof token.meta?.line === 'number' ? token.meta.line : -1;
    break;
   }
  }
  if (line >= 0) break;
 }
 if (line < 0) return null;
 const parts = body.split(/(\r\n|\r|\n)/);
 const target = parts[line * 2];
 if (typeof target !== 'string') return null;
 const match = /^((?:[ \t]*>[ \t]?|[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+)*[ \t]*)\[([ xX])\](?=[ \t]|$)/.exec(target);
 if (!match) return null;
 if ((match[2] !== ' ') === checked) return body;
 parts[line * 2] = match[1] + '[' + (checked ? 'x' : ' ') + ']' + target.slice(match[1].length + 3);
 return parts.join('');
}

export function renderComment(
 body: string,
 mentions: Mention[] = [],
 docId = '',
 profileBase = '/users/',
 linkImages = false,
 options?: RenderCommentOptions
) {
 // The footnote plugin embeds this prefix directly into HTML attributes.
 const env = {
  linkImages,
  interactiveTasks: Boolean(options?.interactiveTasks),
  disabledTasks: Boolean(options?.disabledTasks),
  portal: /^https?:\/\//i.test(profileBase) ? new URL('/', profileBase).href : undefined,
  docId: docId.replace(/[^a-z0-9_-]/gi, '')
 };
 const tokens = markdown.parse(body, env);
 const base = /^https?:\/\//i.test(profileBase) ? profileBase : '/users/';
 const index = mentionIndex(mentions);
 for (const token of prose(tokens)) {
  token.type = 'mention_text';
  token.content = mentionParts(token.content, index).map(part => {
   const label = escape(part.text);
   if (!part.userId) return label;
   const target = base === '/users/' ? '' : ' target="_blank" rel="noreferrer"';
   return '<a class="mention" href="' + escape(base + part.userId) + '"' + target + '>' + label + '</a>';
  }).join('');
 }
 return markdown.renderer.render(tokens, markdown.options, env);
}
