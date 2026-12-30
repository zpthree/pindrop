import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commentMentionIds, renderComment, toggleTaskCheckbox } from '../src/lib/comment-markdown.js';

const sam = { _id: 'a'.repeat(24), username: 'sam_lee', email: 'sam@example.test' };
const users = [sam];

test('comment Markdown renders blocks, inline styles, tasks, tables and scoped footnotes', () => {
 const html = renderComment([
  '## Release', '', '> **Bold** and *italic* with ~~removed~~ text', '',
  '- [x] Done', '- [ ] Pending', '  - Nested', '', '1. One', '2. Two', '',
  '| Item | Status |', '| --- | --- |', '| Test | OK |', '',
  '~~~js', 'a < b', '~~~', '', 'Line one', 'Line two[^note]', '', '[^note]: Detail'
 ].join('\n'), [], 'issue-1');
 for (const part of ['<h2>Release</h2>', '<blockquote>', '<strong>Bold</strong>', '<em>italic</em>',
  '<s>removed</s>', 'checkbox" disabled checked', 'checkbox" disabled>', '<ul>', '<ol>', '<table>',
  '<td>OK</td>', '<code class="language-js">a &lt; b', 'Line one<br>', 'href="#fn-issue-1-1"']) {
  assert.ok(html.includes(part), part);
 }
});

test('mentions work in formatted prose but never notify or create nested links in code, images or links', () => {
 const ignored = ['`@sam_lee`', '[@sam_lee](https://example.test)', '![ @sam_lee](https://example.test/p.png)',
  '', '~~~', '@sam_lee', '~~~'].join('\n');
 assert.equal(commentMentionIds(ignored, users).size, 0);
 assert.doesNotMatch(renderComment(ignored, users), /class="mention"/);
 const body = '**@sam_lee**\n\n> @sam@example.test\n\n- [x] @sam_lee';
 assert.deepEqual([...commentMentionIds(body, users)], [sam._id]);
 assert.equal(renderComment(body, users).split('href="/users/' + sam._id + '"').length, 4);
 assert.ok(renderComment(body, users, 'pdf', 'https://app.test/users/').includes('href="https://app.test/users/' + sam._id + '"'));
});

test('comment rendering escapes HTML and limits navigation while supporting Markdown images and autolinks', () => {
 const html = renderComment('<script>alert(1)</script> @sam_lee\n\n[bad](javascript:alert(1)) ![bad](data:text/html,hi)\n\nhttps://example.test ![ok](https://example.test/image.png)', users);
 assert.doesNotMatch(html, /<script|href="javascript:|src="data:/i);
 assert.match(html, /&lt;script&gt;/);
 assert.match(html, /href="https:\/\/example.test"/);
 assert.match(html, /rel="noopener noreferrer nofollow ugc"/);
 assert.match(html, /<img src="https:\/\/example.test\/image.png" alt="ok".*referrerpolicy="no-referrer"/);
});

test('API comments and notification excerpts link images without contacting their hosts', () => {
 const html = renderComment('![Diagram](https://images.test/a.png)', [], 'comment', '/users/', true);
 assert.doesNotMatch(html, /<img/);
 assert.ok(html.includes('href="https://images.test/a.png"'));
 assert.ok(html.includes('>Diagram</a>'));
});

test('extension links and images resolve on the portal while local fragments stay local',()=>{
 const html=renderComment('[Report](/inbox/123) ![Diagram](files/graph.png) [Note](#note) [Link](https://elsewhere.test/path)', [], '1', 'https://portal.test/users/');
 assert.ok(html.includes('href="https://portal.test/inbox/123"'));
 assert.ok(html.includes('src="https://portal.test/files/graph.png"'));
 assert.ok(html.includes('href="#note"'));
 assert.ok(html.includes('href="https://elsewhere.test/path"'));
});

test('a large directory does not become a regexp, and email tags match whole addresses',()=>{
 const people=Array.from({length:12000},(_,i)=>({_id:i.toString(16).padStart(24,'0'),email:'person+'+i+'@example.test'}));
 const last=people.at(-1)!;
 const body='Ask **@PERSON+11999@example.test** or @person+1@example.test.evil';
 assert.deepEqual([...commentMentionIds(body,people)],[last._id]);
 assert.equal(renderComment(body,people).split('class="mention"').length,2);
});

test('email mentions on real domains stay intact alongside ordinary Markdown email links',()=>{
 const guests=['alex@example.com','sam+qa@example.org'].map((email,i)=>({_id:String(i).repeat(24),email,guest:true}));
 const body='Ask @alex@example.com, **@sam+qa@example.org** or email alex@example.com.';
 assert.deepEqual([...commentMentionIds(body,guests)],guests.map(g=>g._id));
 const html=renderComment(body,guests);
 for(const guest of guests)assert.ok(html.includes('href="/users/'+guest._id+'">@'+guest.email+'</a>'));
 assert.equal(html.match(/href="mailto:/g)?.length,1);
});

test('protocol-relative destinations and email image sources are rejected', () => {
 const html = renderComment('[bad](//example.test/path) ![bad](//example.test/image) ![mail](mailto:x@example.test) [email](mailto:y@example.test)', []);
 assert.doesNotMatch(html, /<img|href="\/\//);
 assert.match(html, /href="mailto:y@example.test"/);
});

test('task list checkboxes combine cleanly with Markdown links and nested checklists', () => {
 const html = renderComment([
  '- [ ] [Verify production checkout](https://prod.example.test/checkout)',
  '- [x] [Check Coder preview](https://5173--dev.coder.example.test/checkout)',
  '- [ ]',
  '  - [X] Nested checked item'
 ].join('\n'), [], 'issue-md');
 assert.ok(html.includes('<li class="task-item"><input type="checkbox" disabled> <a href="https://prod.example.test/checkout" target="_blank" rel="noopener noreferrer nofollow ugc">Verify production checkout</a>'));
 assert.ok(html.includes('<li class="task-item"><input type="checkbox" disabled checked> <a href="https://5173--dev.coder.example.test/checkout" target="_blank" rel="noopener noreferrer nofollow ugc">Check Coder preview</a>'));
 assert.equal(html.match(/<input type="checkbox" disabled>/g)?.length, 2);
 assert.equal(html.match(/<input type="checkbox" disabled checked>/g)?.length, 2);
});

test('interactive task list rendering enables checkboxes with sequential indices and respects disabled state', () => {
 const body = ['- [ ] First', '- [x] Second', '  - [X] Nested'].join('\n');
 const interactive = renderComment(body, [], 'issue-interactive', '/users/', false, { interactiveTasks: true });
 assert.ok(interactive.includes('<input type="checkbox" data-task-index="0"> First'));
 assert.ok(interactive.includes('<input type="checkbox" data-task-index="1" checked> Second'));
 assert.ok(interactive.includes('<input type="checkbox" data-task-index="2" checked> Nested'));
 assert.doesNotMatch(interactive, /disabled/);

 const busy = renderComment(body, [], 'issue-interactive', '/users/', false, { interactiveTasks: true, disabledTasks: true });
 assert.ok(busy.includes('<input type="checkbox" data-task-index="0" disabled> First'));
 assert.ok(busy.includes('<input type="checkbox" data-task-index="1" disabled checked> Second'));
});

test('toggleTaskCheckbox updates the exact markdown checkbox while ignoring code blocks and preserving formatting', () => {
 const body = [
  '```md',
  '- [ ] Not a real checkbox',
  '```',
  '',
  'Inline `- [ ]` text',
  '',
  '- [ ] Repeat item',
  '- [ ] Repeat item',
  '  * [X] Nested uppercase',
  '1. [ ] Numbered task',
  '> - [ ] Quoted task',
  '- [ ]'
 ].join('\r\n');

 const toggledSecond = toggleTaskCheckbox(body, 1, true);
 assert.ok(toggledSecond);
 assert.ok(toggledSecond.includes('```md\r\n- [ ] Not a real checkbox\r\n```'));
 assert.ok(toggledSecond.includes('- [ ] Repeat item\r\n- [x] Repeat item\r\n'));

 const toggledNested = toggleTaskCheckbox(toggledSecond, 2, false);
 assert.ok(toggledNested);
 assert.ok(toggledNested.includes('  * [ ] Nested uppercase\r\n'));

 const toggledNumbered = toggleTaskCheckbox(toggledNested, 3, true);
 assert.ok(toggledNumbered);
 assert.ok(toggledNumbered.includes('1. [x] Numbered task\r\n'));

 const toggledQuoted = toggleTaskCheckbox(toggledNumbered, 4, true);
 assert.ok(toggledQuoted);
 assert.ok(toggledQuoted.includes('> - [x] Quoted task\r\n'));

 const toggledEmpty = toggleTaskCheckbox(toggledQuoted, 5, true);
 assert.ok(toggledEmpty);
 assert.ok(toggledEmpty.endsWith('\r\n- [x]'));

 // Already in requested state returns original markdown unchanged (including uppercase [X]).
 assert.equal(toggleTaskCheckbox(body, 2, true), body);

 // Out-of-range or invalid indices return null.
 assert.equal(toggleTaskCheckbox(body, -1, true), null);
 assert.equal(toggleTaskCheckbox(body, 6, true), null);
 assert.equal(toggleTaskCheckbox(body, 1.5, true), null);
});
