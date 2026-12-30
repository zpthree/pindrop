// Optional end-to-end check. Run with Playwright installed or PLAYWRIGHT_PATH set.
import { discoverOAuthServerInfo, registerClient, startAuthorization } from '@modelcontextprotocol/sdk/client/auth.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { chromium } = await import(process.env.PLAYWRIGHT_PATH ? pathToFileURL(process.env.PLAYWRIGHT_PATH).href : 'playwright');
const origin = 'http://localhost:5194';
const messages = [], errors = [];
const mail = createServer(async (request, response) => {
 let body = '';
 for await (const chunk of request) body += chunk;
 messages.push(JSON.parse(body));
 response.end(JSON.stringify({ ID: 'fixture' }));
});
const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
await new Promise(resolve => mail.listen(0, '127.0.0.1', resolve));
const app = spawn(process.execPath, ['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5194','--strictPort'], {
 env: { ...process.env, APP_ENV:'staging', NODE_ENV:'development', APP_ORIGIN:origin, SITE_ORIGIN:'', BILLING_ADAPTER:'',
  MAILPIT_API_URL:'http://127.0.0.1:' + mail.address().port, AUTH_CODE_SECRET:'synthetic-browser-organization-secret-32-bytes',
  BOOTSTRAP_ADMIN_EMAIL:'admin@shared.test', MONGODB_DATABASE:'org_ui', MONGODB_URI:mongo.getUri() },
 stdio:'ignore'
});
let browser;
try {
 let ready=false;
 for(let i=0;i<150;i++){
  try { if((await fetch(origin+'/api/me')).status===401){ready=true;break;} } catch {}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(ready,'app readiness timeout');
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext();
 const page=await context.newPage();
 page.setDefaultTimeout(12000);
 page.on('pageerror',error=>errors.push(error.message));
 const click = name => page.getByRole('button',{name,exact:true}).click();
 const fits = async () => assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
 const checkDivider = async (selector, expectedWidth) => {
  const divider = await page.locator(selector).evaluate(element => {
   const rule = element.tagName === 'HR';
   const style = getComputedStyle(element, rule ? null : '::after');
   return {
    width: Math.round(parseFloat(style.width)),
    expectedWidth: rule ? element.parentElement.clientWidth : document.body.clientWidth,
    height: style.height,
    edge: element.tagName === 'HEADER' ? style.bottom : style.top,
    pattern: style.backgroundImage
   };
  });
  assert.equal(divider.width, expectedWidth ?? divider.expectedWidth);
  assert.equal(divider.height, '1.5px');
  if (selector.startsWith('header') || selector.startsWith('footer')) assert.equal(divider.edge, '0px');
  assert.match(divider.pattern, /repeating-linear-gradient.*10px.*16px/);
 };
 const checkButton = async (selector, outline = false) => {
  const button = page.locator(selector);
  await page.mouse.move(0, 0);
  const styles = () => button.evaluate(async element => {
   const style = getComputedStyle(element);
   await Promise.all(element.getAnimations().map(animation => animation.finished));
   return [style.backgroundColor, style.color, style.textDecorationLine, style.gap];
  });
  const ink = 'rgb(42, 35, 36)', paper = 'rgb(255, 255, 255)', accent = 'rgb(237, 2, 10)';
  assert.deepEqual(await styles(), [outline ? 'rgba(0, 0, 0, 0)' : ink, outline ? ink : paper, 'none', '6px']);
  await button.hover();
  assert.deepEqual(await styles(), [outline ? ink : accent, paper, 'none', '6px']);
 };
 const checkFooter = async () => {
  await checkDivider('footer.marketing-bar');
  const footer = page.locator('footer .bar-inner');
  assert.equal(await footer.locator('a[href="https://zachpatrick.com/"]').innerText(),'Zach Patrick');
  const {x, width} = await footer.boundingBox();
  const {viewport, expected} = await page.evaluate(() => {
   const probe = document.createElement('div');
   probe.style.cssText = 'width:var(--shell-max-width);max-width:calc(100% - 2 * var(--gutter))';
   document.body.appendChild(probe);
   const expected = probe.getBoundingClientRect().width;
   probe.remove();
   return {viewport:document.body.clientWidth, expected};
  });
  assert.ok(Math.abs(width - expected) < 1 && Math.abs(x - (viewport - expected) / 2) < 1);
  return {x, width};
 };
 const checkPublicPage = async () => {
  await checkDivider('header.marketing-bar');
  await checkFooter();
  assert.equal(await page.locator('header .wordmark').getAttribute('href'), '/login');
  assert.equal(await page.locator('footer a[href="/changelog"]').count(), 1);
  await fits();
 };
 const checkDarkPalette = async () => {
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await page.evaluate(() => {
   const background = node => getComputedStyle(node).backgroundColor;
   const matches = (selector, property, token, pseudo = null) => {
    const swatch = document.createElement('span');
    swatch.style.backgroundColor = 'var(' + token + ')';
    document.body.appendChild(swatch);
    const expected = background(swatch);
    swatch.remove();
    for (const element of document.querySelectorAll(selector)) {
     if (!getComputedStyle(element, pseudo)[property].includes(expected)) {
      throw new Error(location.pathname + ' ' + selector + ' should use ' + token);
     }
    }
   };
   matches('.marketing', 'backgroundColor', '--fn-canvas');
   matches('.marketing .marketing-bar', 'backgroundImage', '--fn-border', '::after');
   matches('.sign-in .card, .sign-in input', 'backgroundColor', '--fn-surface');
   matches('.marketing .marketing-button:not(.outline)', 'backgroundColor', '--fn-soft');
  });
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
 };
 await page.goto(origin+'/request-access',{waitUntil:'networkidle'});
 await page.getByRole('heading',{name:'Request access'}).waitFor();
 assert.equal(await page.locator('main form').evaluate(form=>form.checkValidity()),false);
 await checkDarkPalette();
 for (const width of [1440, 860, 390, 320]) {
  await page.setViewportSize({width,height:900});
  await checkPublicPage();
 }
 await page.locator('footer').getByRole('link',{name:'Changelog'}).click();
 await page.waitForURL(origin+'/changelog');
 await page.getByRole('heading',{name:'Changelog',exact:true}).waitFor();
 await page.locator('article.release').first().waitFor();
 await checkDarkPalette();
 for (const width of [320, 390, 860, 1280]) {
  await page.setViewportSize({width,height:900});
  await checkPublicPage();
 }
 await page.locator('header').getByRole('link',{name:'Sign in'}).click();
 await page.waitForURL(origin+'/login');
 await page.getByLabel('Email address').waitFor();
 await checkDarkPalette();
 await checkPublicPage();
 await checkButton('main .marketing-button');
 await checkButton('header .marketing-button', true);
 await page.locator('header').getByRole('link',{name:'Request access'}).click();
 await page.waitForURL(origin+'/request-access');
 await page.getByLabel('Email address').fill('pastor@shared.test');
 await click('Request access');
 await page.getByText(/Request received/).waitFor();
 assert.equal(messages.at(-1).To[0].Email,'admin@shared.test');
 await page.locator('header').getByRole('link',{name:'Sign in'}).click();
 await page.waitForURL(origin+'/login');
 await page.getByLabel('Email address').fill('admin@shared.test');
 await click('Send sign-in code');
 await page.getByLabel('Email code').waitFor();
 await page.goto(messages.at(-1).Text.split('\n')[1]);
 await page.waitForURL(origin+'/issues');
 await page.waitForLoadState('networkidle');
 await checkDivider('header.app-topbar');
 const session = async () => (await context.cookies(origin)).find(cookie=>cookie.name==='feedback_session')?.value;
 const originalSession = await session();
 assert.ok(originalSession);
 const profile = () => page.getByRole('button',{name:/Profile menu for/}).click();
 const openSettings = async title => {
  await profile();
  await page.getByRole('menuitem',{name:title,exact:true}).click();
 };
 const checkAppHeader = async () => {
  const footer = await checkFooter();
  for (const selector of ['.app-topbar .bar-inner','main.content']) {
   const {x, width} = await page.locator(selector).boundingBox();
   assert.deepEqual({x, width}, footer, selector);
  }
  assert.equal(await page.locator('.app-topbar a[href="/organizations"], .workspace-badge, .mobile-team').count(),0);
  assert.ok(await page.evaluate(()=>getComputedStyle(document.querySelector('.app-topbar')).backgroundColor === getComputedStyle(document.querySelector('.dashboard')).backgroundColor));
 };
 for (const width of [1600, 1024, 900, 390, 1280]) {
  await page.setViewportSize({width,height:900});
  await checkAppHeader();
  await fits();
 }
 // The first item must be focusable immediately, before usage finishes loading.
 const trigger = page.getByRole('button',{name:/Profile menu for/});
 await trigger.press('ArrowDown');
 const storage = page.locator('[role="menuitem"][href="/storage"]');
 assert.ok(await storage.evaluate(link => link === document.activeElement && getComputedStyle(link).outlineStyle === 'solid'));
 await page.keyboard.press('Enter');
 await page.waitForURL(origin+'/storage');
 await page.getByRole('heading',{name:'Storage',exact:true}).waitFor();
 assert.ok(await trigger.evaluate(button => button.classList.contains('active')));
 await page.setViewportSize({width:390,height:800});
 await fits();
 // Use the real report-scoped guest search, including mobile edge clamping.
 const write = async (path,data,method='POST') => {
  const response=await page.request.fetch(origin+'/api/'+path,{method,headers:{Origin:origin},data});
  assert.ok(response.ok(),path+' '+response.status());
  return response.json();
 };
 const temporaryProject=await write('projects',{name:'Storage fixture'});
 const shot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=';
 const temporaryIssue=await write('reports',{projectId:temporaryProject._id,title:'Storage example',page:'https://fixture.test/',environment:'production',screenshot:shot});
 await write('reports',{projectId:temporaryProject._id,title:'Recent issue',page:'https://fixture.test/',environment:'production'});
 await page.reload({waitUntil:'networkidle'});
 const manager = page.locator('.cleanup');
 const firstItem = manager.locator('.records .name').first();
 const sortBy = async name => {
  await manager.getByRole('combobox',{name:'Sort by',exact:true}).click();
  await page.getByRole('option',{name,exact:true}).click();
 };
 await firstItem.getByText('Storage example').waitFor();
 await click('Largest first');
 await firstItem.getByText('Recent issue').waitFor();
 await sortBy('Date created');
 await firstItem.getByText(/Created /).waitFor();
 await firstItem.getByText('Recent issue').waitFor();
 await fits();
 await click('Newest first');
 await firstItem.getByText('Storage example').waitFor();
 await page.setViewportSize({width:1280,height:900});
 await manager.getByRole('searchbox').fill('Storage example');
 await click('Search');
 await manager.getByText('Recent issue').waitFor({state:'detached'});
 await sortBy('Last activity');
 await firstItem.getByText(/Last activity /).waitFor();
 assert.equal(await manager.locator('.records .entry').count(),1);
 await fits();
 await page.setViewportSize({width:390,height:800});
 await click('Remove assets');
 const cleanup = page.getByRole('dialog');
 await cleanup.getByText(/1 file to remove/).waitFor();
 await fits();
 await cleanup.getByRole('button',{name:'Cancel'}).click();
 assert.equal((await page.request.get(origin+'/api/reports/'+temporaryIssue._id+'/screenshot')).status(),200);
 await click('Remove assets');
 await cleanup.getByRole('button',{name:'Remove assets'}).click();
 await page.getByText(/Removed 1 file/).waitFor();
 assert.equal((await page.request.get(origin+'/api/reports/'+temporaryIssue._id+'/screenshot')).status(),404);
 await page.getByRole('link',{name:'Storage example'}).waitFor();
 await page.locator('.cleanup').getByRole('button',{name:'Projects',exact:true}).click();
 await click('Delete project');
 const confirm = cleanup.getByRole('button',{name:'Delete project'});
 await confirm.waitFor();
 assert.ok(await confirm.isDisabled());
 await cleanup.getByRole('textbox').fill('DELETE');
 await confirm.click();
 await page.getByText(/Deleted Storage fixture/).waitFor();
 assert.equal((await page.request.get(origin+'/api/reports/'+temporaryIssue._id)).status(),404);
 await click('Delete organization');
 await cleanup.getByRole('button',{name:'Cancel'}).click();
 const project=await write('projects',{name:'Mention fixture'});
 await write('projects/'+project._id,{visitorFeedback:true},'PATCH');
 await write('visitor-feedback/'+project._id,{title:'Guest note',page:'https://fixture.test/',email:'guest@example.test'});
 const issue=await write('reports',{projectId:project._id,title:'Test mentions',page:'https://fixture.test/',environment:'production'});
 await page.setViewportSize({width:390,height:800});
 await page.goto(origin+'/issues/'+issue._id,{waitUntil:'networkidle'});
 const composer=page.getByPlaceholder('Add a comment…');
 await composer.fill('Please check the comments @');
 const menu=page.locator('.mention-menu:popover-open');
 await menu.getByText('@guest@example.test',{exact:true}).waitFor();
 const labels=await menu.locator('button > span:last-child').allTextContents();
 assert.equal(labels.length,2);
 assert.equal(labels[1],'@guest@example.test');
 const bounds=await menu.boundingBox();
 assert.ok(bounds.x>=7&&bounds.x+bounds.width<=383);
 // Scroll the page while the trigger stays visible. The menu should
 // remain just beyond the first line of the textarea in viewport space.
 await composer.evaluate(input=>{
  document.body.style.paddingBottom='100vh';
  input.scrollIntoView({block:'center'});
 });
 for(const delta of [75,-40]){
  const distance=await composer.evaluate(async(input,delta)=>{
   window.scrollBy(0,delta);
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   if(scrollY<=0)throw Error('Expected a scrolled page');
   const box=input.getBoundingClientRect(),style=getComputedStyle(input);
   const lineTop=box.top+input.clientTop+parseFloat(style.paddingTop)-input.scrollTop;
   const picker=document.querySelector('.mention-menu:popover-open').getBoundingClientRect();
   return picker.top-lineTop-parseFloat(style.lineHeight);
  },delta);
  assert.ok(Math.abs(distance-6)<6,'picker gap from scrolled line '+distance);
 }
 await page.evaluate(()=>document.body.style.paddingBottom='');
 await composer.press('Escape');
 await composer.press('Shift');
 assert.equal(await menu.count(),0);
 assert.equal(await composer.inputValue(),'Please check the comments @');
 await composer.fill('Hello @GUE world');
 await composer.evaluate(input=>input.setSelectionRange(10,10));
 await composer.press('Shift');
 await menu.getByText('@guest@example.test',{exact:true}).click();
 assert.equal(await composer.inputValue(),'Hello @guest@example.test world');
 assert.equal(await menu.count(),0);
 await click('Preview');
 await page.locator('.preview a.mention').filter({hasText:'@guest@example.test'}).waitFor();
 await click('Comment');
 await composer.waitFor();
 await page.locator('a.mention').filter({hasText:'@guest@example.test'}).waitFor();
 const edit=page.getByRole('button',{name:'Edit comment'});
 await edit.waitFor();
 const commentId=await edit.evaluate(button=>button.closest('[id^="comment-"]').id.slice('comment-'.length));
 await edit.click();
 const editor=page.locator('form').filter({has:page.getByRole('button',{name:'Save changes'})});
 await editor.locator('textarea').fill('Check '+labels[0]);
 const previewRequest=page.waitForRequest(req=>req.url().endsWith('/reports/'+issue._id+'/mentions')&&req.postDataJSON()?.preview);
 await editor.getByRole('button',{name:'Preview'}).click();
 assert.equal((await previewRequest).postDataJSON().commentId,commentId);
 await editor.locator('.preview a.mention').filter({hasText:labels[0]}).waitFor();
 await editor.getByRole('button',{name:'Cancel'}).click();
 await page.setViewportSize({width:1280,height:900});
 await page.goto(origin+'/issues',{waitUntil:'networkidle'});
 const rows=page.locator('.report-row');
 const tooltip=page.locator('.url-tooltip:popover-open');
 await rows.nth(1).locator('.report-link').focus();
 await page.keyboard.press('Shift+Tab');
 await rows.first().locator('.report-link').focus();
 await tooltip.waitFor();
 await page.keyboard.press('Escape');
 await tooltip.waitFor({state:'hidden'});
 await rows.first().locator('.report-meta').hover();
 await tooltip.waitFor();
 await page.mouse.move(0,0);
 await tooltip.waitFor({state:'hidden'});
 await rows.first().locator('.report-meta').hover();
 await rows.nth(1).locator('.report-meta').hover();
 assert.equal(await tooltip.count(),1);
 await rows.nth(1).locator('.url-tooltip').click();
 assert.equal(page.url(),origin+'/issues');
 await page.keyboard.press('Escape');
 const resource=new URL('/mcp',origin);
 const {authorizationServerMetadata:metadata}=await discoverOAuthServerInfo(resource);
 const redirectUrl='https://client.example.test/callback';
 const clientInformation=await registerClient(origin,{metadata,clientMetadata:{
  client_name:'Test assistant',redirect_uris:[redirectUrl],token_endpoint_auth_method:'none'
 }});
 const {authorizationUrl}=await startAuthorization(origin,{metadata,clientInformation,resource,redirectUrl,state:'test-state',scope:'issues:read'});
 await page.goto(authorizationUrl.href,{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Allow access'}).click();
 await page.getByRole('combobox',{name:'Search Project',exact:true}).fill('Mention fixture');
 await page.getByRole('option',{name:'Mention fixture'}).click();
 assert.equal(await page.locator('select[name=projectId]').inputValue(),project._id);
 await page.goto(origin+'/issues',{waitUntil:'networkidle'});
 await page.emulateMedia({colorScheme:'dark'});
 await checkAppHeader();
 await page.emulateMedia({colorScheme:'light'});
 await openSettings('Organization settings');
 await page.waitForURL(origin+'/settings/organization');
 assert.equal(await page.getByLabel('Organization name').inputValue(),'My organization');
 const chooseFrequency = async (name, option) => {
  const picker = page.getByRole('combobox',{name,exact:true});
  await picker.click();
  await page.getByRole('combobox',{name:'Search '+name,exact:true}).fill(option);
  await page.getByRole('option',{name:option,exact:true}).click();
  assert.equal(await picker.innerText(),option);
 };
 const issues = page.locator('#frequency-newIssue');
 assert.equal(await issues.count(),0);
 const mentions = page.locator('#frequency-mention');
 assert.equal(await mentions.inputValue(), 'daily');
 await chooseFrequency('Mentions','Hourly digest');
 const identity=await (await page.request.get(origin+'/api/me')).json();
 await write('notification-settings',{organizationId:identity.organization.id,userId:identity.user._id,
  scope:'organization',preferences:{mention:'daily',assignment:'off'}},'PATCH');
 await page.getByLabel('Organization name').fill('Studio');
 await click('Save name');
 await page.getByText('Organization name saved.').waitFor();
 assert.equal(await mentions.inputValue(),'hourly','preserves an unsaved change on refresh');
 assert.equal(await page.locator('#frequency-assignment').inputValue(),'off','refreshes untouched preferences');
 await click('Save notification defaults');
 await page.getByText('Organization defaults saved.').waitFor();
 await page.getByRole('link',{name:'Profile',exact:true}).click();
 await page.waitForURL(origin+'/settings/profile');
 assert.equal(await mentions.count(), 0);
 const accountGroup = page.locator('.nav-group').filter({hasText:'Account settings'});
 await accountGroup.getByRole('link',{name:'Email notifications',exact:true}).click();
 await page.waitForURL(origin+'/settings/email-notifications');
 assert.equal(await mentions.inputValue(), 'inherit');
 assert.match(await mentions.locator('option:checked').textContent(), /Hourly digest/);
 assert.equal(await issues.inputValue(),'off');
 await chooseFrequency('New issues','Daily digest');
 await chooseFrequency('Mentions','Live');
 await click('Save email preferences');
 await page.getByText('Email preferences saved.').waitFor();
 await page.reload({waitUntil:'networkidle'});
 assert.equal(await mentions.inputValue(),'live');
 assert.equal(await issues.inputValue(),'daily');
 await page.setViewportSize({width:360,height:760});
 await fits();
 await page.setViewportSize({width:1280,height:900});
 await chooseFrequency('Mentions','Organization default (Hourly digest)');
 await click('Save email preferences');
 await page.getByText('Email preferences saved.').waitFor();
 await page.getByRole('link',{name:'API access',exact:true}).click();
 const endpoints = page.getByRole('region',{name:'API endpoints'});
 await endpoints.waitFor();
 for (const width of [1280, 390]) {
  await page.setViewportSize({width,height:530});
  await endpoints.evaluate(region => {
   region.scrollIntoView({block:'start'});
   region.scrollLeft = 100;
  });
  const positions = await endpoints.evaluate(async region => {
   const table = region.querySelector('table');
   await new Promise(resolve => requestAnimationFrame(resolve));
   const head = table.tHead;
   const samples = [];
   // Read immediately after scrolling, before a scroll listener could correct a jump.
   for (const delta of [35, 60, -45, 20]) {
    window.scrollBy(0, delta);
    samples.push({
     scroll: window.scrollY,
     documentTop: head.getBoundingClientRect().top + window.scrollY,
     aligned: [...head.rows[0].cells].every((cell, i) =>
      Math.abs(cell.getBoundingClientRect().left - table.tBodies[0].rows[0].cells[i].getBoundingClientRect().left) < 1)
    });
    await new Promise(resolve => requestAnimationFrame(resolve));
   }
   return samples;
  });
  assert.ok(positions[1].scroll > positions[0].scroll, 'the page scrolled');
  assert.ok(positions.every(p => Math.abs(p.documentTop - positions[0].documentTop) < 1 && p.aligned),
   'column labels scroll with the table and stay aligned at ' + width + ' ' + JSON.stringify(positions));
 }
 await page.setViewportSize({width:1280,height:900});
 await page.getByRole('link',{name:'White-labeling',exact:true}).click();
 await page.getByLabel('App name',{exact:true}).fill('Studio feedback');
 await click('Emerald');
 await click('Save branding');
 await page.getByText('Branding saved.').waitFor();
 await page.reload({waitUntil:'networkidle'});
 assert.equal(await page.locator('#brand-color-hex').inputValue(),'#059669');
 await page.getByRole('link',{name:'Studio feedback home'}).click();
 await page.waitForURL(origin+'/issues');
 await page.getByRole('link',{name:'Projects',exact:true}).click();
 await page.waitForURL(origin+'/projects');
 await page.goto(origin+'/login',{waitUntil:'networkidle'});
 await page.waitForURL(origin+'/issues');
 assert.ok(await session()===originalSession, 'returning via login must keep the session');
 assert.equal(messages.length,2);
 await openSettings('Site settings');
 await page.getByText('pastor@shared.test',{exact:true}).waitFor();
 await page.setViewportSize({width:390,height:900});
 await fits();
 await click('Approve');
 await page.getByRole('dialog').getByRole('button',{name:'Approve'}).click();
 await page.getByText('Approval sent to pastor@shared.test.').waitFor();
 await page.setViewportSize({width:1280,height:900});
 // An explicit magic link must still be consumed when another session is active.
 const challenge=await context.request.post(origin+'/api/auth/request',{
  headers:{Origin:origin},data:{email:'pastor@shared.test',next:'/projects'}
 });
 assert.ok(challenge.ok());
 await page.goto(messages.at(-1).Text.split('\n')[1]);
 await page.waitForURL(origin+'/organizations?next=%2Fprojects');
 await checkFooter();
 assert.ok(await session() && await session()!==originalSession);
 await checkDivider('header.app-topbar');
 await page.getByPlaceholder('Your team’s name').fill('Grace Church');
 await click('Create organization');
 await page.waitForURL(origin+'/projects');
 await page.waitForLoadState('networkidle');
 await click('New project');
 await page.getByRole('dialog',{name:'New project'}).waitFor();
 await page.getByLabel('Project name').fill('Sunday website');
 await click('Create project');
 await page.getByText('Sunday website',{exact:true}).waitFor();
 await openSettings('Organization settings');
 assert.equal(await page.getByLabel('Organization name').inputValue(),'Grace Church');
 await page.getByRole('link',{name:'Members & invitations'}).click();
 await page.setViewportSize({width:390,height:900});
 await fits();
 await page.getByLabel('Email address').fill('volunteer@elsewhere.test');
 await click('Send invitation');
 await page.getByText(/Invitation sent to/).waitFor();
 const sibling=await page.context().newPage();
 await sibling.goto(origin+'/projects',{waitUntil:'networkidle'});
 await sibling.getByText('Sunday website',{exact:true}).waitFor();
 await fits();
 await openSettings('Profile settings');
 await page.waitForURL(origin+'/settings/profile');
 await checkAppHeader();
 await page.getByRole('button',{name:/Profile menu for/}).click();
 await page.getByRole('menuitem',{name:'Log out'}).click();
 await page.waitForURL(origin+'/login');
 await sibling.waitForURL(/\/login\?next=/);
 await sibling.close();
 await page.waitForLoadState('networkidle');
 await page.setViewportSize({width:390,height:900});
 await page.goto(messages.at(-1).Text.split('\n')[2],{waitUntil:'networkidle'});
 await checkPublicPage();
 await page.getByLabel('Email address').fill('volunteer@elsewhere.test');
 await click('Send sign-in code');
 await page.getByLabel('Email code').waitFor();
 await page.getByLabel('Email code').fill(messages.at(-1).Text.match(/one-time code: (\d{6})/)[1]);
 await click('Sign in');
 await page.getByRole('button',{name:'Join'}).waitFor();
 assert.equal(await page.locator('header .brand-link').getAttribute('href'),'/organizations');
 await fits();
 await click('Join');
 await page.waitForURL(origin+'/issues');
 await page.waitForLoadState('networkidle');
 await checkAppHeader();
 await profile();
 assert.equal(await page.getByRole('menuitem',{name:'Organization settings'}).count(),0);
 await page.getByRole('menuitem',{name:'Profile settings'}).click();
 await page.waitForURL(origin+'/settings/profile');
 assert.equal(await page.locator('nav.settings-nav a[href="/settings/white-labeling"], nav.settings-nav a[href^="/settings/organization"]').count(),0);
 await fits();
 await page.getByRole('link',{name:'Issues 0',exact:true}).click();
 await page.waitForURL(origin+'/issues');
 await page.getByRole('link',{name:'Projects',exact:true}).click();
 await page.getByText('Sunday website',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'New project'}).count(),0);
 await page.goto(origin+'/storage',{waitUntil:'networkidle'});
 assert.equal(await page.getByRole('button',{name:'Delete organization'}).count(),0);
 assert.equal((await page.request.get(origin+'/api/storage/manage?kind=issue')).status(),403);
 assert.equal((await page.request.post(origin+'/api/storage/cleanup',{headers:{Origin:origin},data:{kind:'organization',id:'',mode:'delete'}})).status(),403);
 assert.deepEqual(errors,[]);
 console.log('PASS browser: request access, login, responsive changelog, organization navigation, session resume, magic link, create, admin settings, branding, invite, logout, mobile code and join.');
} finally {
 await browser?.close();
 if (app.exitCode===null) { const done=new Promise(resolve=>app.once('exit',resolve)); app.kill('SIGTERM'); await done; }
 mail.close();
 await mongo.stop();
}
