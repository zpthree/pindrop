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
 env: { ...process.env, APP_ENV:'staging', NODE_ENV:'development', APP_ORIGIN:origin,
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
    expectedWidth: rule ? element.parentElement.clientWidth : document.documentElement.clientWidth,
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
 const checkFooter = async (home = false) => {
  if (!home) await checkDivider('footer.marketing-bar');
  const footer = page.locator('footer .bar-inner');
  assert.equal(await footer.locator('a[href="https://zachpatrick.com/"]').innerText(),'Zach Patrick');
  const {x, width} = await footer.boundingBox();
  const {viewport, expected} = await page.evaluate(() => {
   const probe = document.createElement('div');
   probe.style.cssText = 'width:var(--shell-max-width);max-width:calc(100% - 2 * var(--gutter))';
   (document.querySelector('.landing') || document.body).appendChild(probe);
   const expected = probe.getBoundingClientRect().width;
   probe.remove();
   return {viewport:document.documentElement.clientWidth, expected};
  });
  assert.ok(Math.abs(width - expected) < 1 && Math.abs(x - (viewport - expected) / 2) < 1);
  return {x, width};
 };
 const checkMarketing = async (home = false) => {
  if (!home) await checkDivider('header.marketing-bar');
  await checkFooter(home);
  assert.equal(await page.locator('header a[href="/#how"]').count(), 1);
  assert.equal(await page.locator('header .wordmark').getAttribute('href'), '/');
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
   matches('.marketing:not(.landing) .marketing-bar', 'backgroundImage', '--fn-border', '::after');
   matches('.sign-in .card, .sign-in input, .landing .inbox, #request-access label', 'backgroundColor', '--fn-surface');
   matches('.marketing:not(.landing) .marketing-button:not(.outline)', 'backgroundColor', '--fn-soft');
  });
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'});
 };
 const checkStatusTags = async () => {
  const tags = await page.locator('.status-tags .status-tag').evaluateAll(elements => elements.map(element => {
   const label = getComputedStyle(element);
   const dot = getComputedStyle(element, '::before');
   return {
    text: element.textContent, background: label.backgroundColor, color: label.color,
    dot: dot.backgroundColor, width: dot.width, height: dot.height
   };
  }));
  assert.deepEqual(tags.map(tag => tag.text), ['Open', 'In progress', 'Changes required', 'Done']);
  assert.equal(new Set(tags.map(tag => tag.color)).size, 1);
  assert.equal(new Set(tags.map(tag => tag.dot)).size, 4);
  for (const tag of tags) {
   assert.equal(tag.background, 'rgba(0, 0, 0, 0)');
   assert.notEqual(tag.dot, tag.background);
   assert.equal(tag.width, '8px');
   assert.equal(tag.height, tag.width);
  }
  return tags.map(tag => tag.dot);
 };
 await page.goto(origin,{waitUntil:"networkidle"});
 await page.evaluate(() => document.fonts.ready);
 assert.ok(await page.evaluate(() => [...document.querySelectorAll('h1,h2')].every(heading =>
  getComputedStyle(heading).fontFamily.includes('Rubik') && document.fonts.check('600 34px "Rubik Variable"'))));
 assert.ok(await page.locator('h1').evaluate(title => [title,...title.querySelectorAll('*')].every(element =>
  getComputedStyle(element).fontStyle==='normal' && getComputedStyle(element).color===getComputedStyle(title).color)));
 assert.equal(await page.locator('h1 .highlight').textContent(),'where it matters.');
 const homeSignIn = page.locator('header').getByRole('link',{name:'Sign in',exact:true});
 const repository = page.locator('header').getByRole('link',{name:'GitHub repository'});
 const preview = page.getByRole('region',{name:'Interactive sample website with feedback pins'});
 const inbox = page.getByRole('group',{name:'Interactive sample inbox'});
 const pdf = page.getByRole('group',{name:'Interactive sample PDF review'});
 const previousPage = pdf.getByRole('button',{name:'Previous PDF page'});
 const nextPage = pdf.getByRole('button',{name:'Next PDF page'});
 await preview.getByRole('img',{name:/Joe's Fruit Market/}).waitFor();
 assert.equal(await preview.locator('#sample-note strong').textContent(),'Jerry');
 assert.equal(await preview.locator('#sample-note p').textContent(),'can we not use AI slop on our company landing page?');
 await inbox.getByText("Joe's Fruit Market").waitFor();
 await pdf.getByRole('img',{name:/Joe's Fruit Market/}).waitFor();
 assert.deepEqual(await inbox.getByRole('img').evaluateAll(images=>images.map(image=>image.alt)),[
  'Assigned to Elaine','Assigned to Jerry','Assigned to George'
 ]);
 assert.equal(await preview.getByRole('button').count(),2);
 assert.equal(await homeSignIn.getAttribute('href'),'/login');
 assert.equal(await repository.getAttribute('href'),'https://github.com/zpthree/usepindrop.com');
 for (const width of [1440, 1024, 851, 850, 701, 700, 600, 390, 320]) {
  await page.setViewportSize({width,height:900});
  await fits();
  await checkMarketing(true);
  await checkDivider('main > hr',await page.locator('#how').evaluate(section=>section.clientWidth));
  assert.ok(await homeSignIn.isVisible());
  assert.ok(await repository.isVisible());
  assert.equal(await page.locator('header a[href="#file-reviews"]').isVisible(),width>700);
  assert.equal(await page.locator('header a[href="#chrome-extension"]').isVisible(),width>700);
  for (const number of [2,1]) {
   const pin=preview.getByRole('button',{name:new RegExp('Read note '+number)});
   await pin.click();
   const bubble=preview.locator('#sample-note .note');
   assert.equal(await pin.getAttribute('aria-pressed'),'true');
   assert.equal(await bubble.locator('strong').textContent(),number===1 ? 'Jerry' : 'Elaine');
   assert.match(await bubble.innerText(),number===1 ? /AI slop/ : /Shop produce/);
   const box=await bubble.boundingBox();
   const frame=await page.locator('.art').boundingBox();
   if(number===2){
    const shop=await preview.getByText('Shop now',{exact:true}).boundingBox();
    const marker=await pin.boundingBox();
    assert.ok(shop.x+shop.width<=marker.x && shop.y+shop.height<=box.y, 'Shop now is covered at '+width);
   }
   assert.ok(box.x>=frame.x && box.y>=frame.y && box.x+box.width<=frame.x+frame.width && box.y+box.height<=frame.y+frame.height);
   for(const button of await page.locator('.art button').all()){
    const rect=await button.boundingBox();
    const dx=Math.max(box.x-rect.x-rect.width,rect.x-box.x-box.width,0);
    const dy=Math.max(box.y-rect.y-rect.height,rect.y-box.y-box.height,0);
    assert.ok(dx>0 || dy>0, 'bubble covers a pin at '+width);
    if(await button.getAttribute('aria-pressed')==='true')assert.ok(Math.hypot(dx,dy)<frame.width*.12,'bubble too far from pin '+number+' at '+width);
   }
  }
 }
 await preview.getByRole('button',{name:/Read note 1/}).click();
 assert.equal(await preview.locator('#sample-note').innerText(),'');
 for (const width of [320,701,1280]) {
  await page.setViewportSize({width,height:900});
  const comment = pdf.locator('#file-comment');
  assert.ok(await previousPage.isDisabled());
  assert.equal(await comment.locator('strong').textContent(),'George');
  assert.match(await comment.innerText(),/Navel oranges/);
  const headlinePin = pdf.getByRole('button',{name:'Comment 1 on the headline'});
  await headlinePin.click();
  assert.ok(await comment.isHidden());
  await nextPage.click();
  assert.ok(await nextPage.isDisabled());
  assert.equal(await comment.locator('strong').textContent(),'Kramer');
  assert.ok(await pdf.getByRole('img',{name:/Page 2 of 2.*Cherries/}).isVisible());
  assert.equal(await pdf.getByRole('button',{name:'Comment 2 on the price'}).getAttribute('aria-expanded'),'true');
  assert.match(await comment.innerText(),/sale price/);
  await previousPage.click();
  assert.equal(await headlinePin.getAttribute('aria-expanded'),'true');
  assert.match(await comment.innerText(),/Navel oranges/);
 }
 const statuses = inbox.getByRole('button');
 assert.deepEqual(await statuses.allTextContents(),['Open','In progress','Done']);
 for (const [i,status] of ['Open','In progress','Done'].entries()) {
  const control = statuses.nth(i);
  await control.click();
  assert.equal(await control.textContent(),status==='Done' ? 'Open' : 'Done');
  await control.click();
  assert.equal(await control.textContent(),status);
 }
 await page.setViewportSize({width:1280,height:900});
 for (const [link,id] of [['How it works','how'],['File reviews','file-reviews'],['Chrome extension','chrome-extension'],['Request access','request-access']]) {
  await page.getByRole('link',{name:link,exact:true}).click();
  await page.waitForURL(origin+'/#'+id);
  assert.ok(await page.locator('#'+id).evaluate(el=>{
   const {top,bottom}=el.getBoundingClientRect();
   return top<innerHeight && bottom>0;
  }), id+' is visible after following its link');
 }
 assert.match(await page.getByRole('link',{name:'Add to Chrome'}).getAttribute('href'),/^https:\/\/chromewebstore\.google\.com\/detail\//);
 assert.equal(await page.locator('#request-access form').evaluate(form=>form.checkValidity()),false);
 await checkDarkPalette();
 for (const title of ['Privacy Policy','Terms and Conditions']) {
  await page.locator('footer').getByRole('link',{name:title}).click();
  await page.getByRole('heading',{name:title,exact:true}).waitFor();
  await checkDarkPalette();
  for (const width of [1440, 860, 390, 320]) {
   await page.setViewportSize({width,height:900});
   await fits();
   await checkMarketing();
  }
 }
 await page.getByRole('link',{name:'Style guide'}).click();
 await page.waitForURL(origin+'/style-guide');
 await page.getByRole('heading',{name:'Typography'}).waitFor();
 await checkDarkPalette();
 await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
 for(const width of [1440,980,768,390,320]){
  await page.setViewportSize({width,height:900});
  await fits();
  await checkMarketing();
  await checkDivider('main > hr');
  await checkDivider('.examples hr:first-of-type');
 }
 await click('Light theme');
 await checkButton('#buttons .marketing-button:not(.outline)');
 await checkButton('#buttons .marketing-button.outline', true);
 const lightDots = await checkStatusTags();
 const ink=page.getByRole('button',{name:'Copy --fn-ink',exact:true});
 const lightInk=await ink.locator('small').innerText();
 await click('Dark theme');
 await page.waitForFunction(value=>document.querySelector('[aria-label="Copy --fn-ink"] small').innerText!==value,lightInk);
 assert.notDeepEqual(await checkStatusTags(), lightDots);
 await ink.click();
 await page.getByText(/^Copied #/).waitFor();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),(await ink.locator('small').innerText()).toLowerCase());
 await click('System theme');
 for(const filename of ['pindrop.svg','pindrop-horizontal.svg']){
  const download=page.waitForEvent('download');
  await page.locator('a[download="'+filename+'"]').click();
  const asset=await download;
  assert.equal(asset.suggestedFilename(),filename);
  assert.equal(await asset.failure(),null);
 }
 const liveStatus = page.locator('#buttons [aria-live="polite"]');
 for (const [action, status] of [['Resolve note','resolved'], ['Reopen note','open']]) {
  await click(action);
  const sample = page.locator(`.status-tags [data-status="${status}"]`);
  const dotColor = element => getComputedStyle(element, '::before').backgroundColor;
  assert.equal(await liveStatus.textContent(), await sample.textContent());
  assert.equal(await liveStatus.evaluate(dotColor), await sample.evaluate(dotColor));
 }
 await click('Expand');
 await click('Copy CSS');
 await page.getByText('CSS copied').waitFor();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await page.locator('#css-example').textContent());
 await click('Collapse');
 await click('Try submission');
 assert.equal(await page.locator('form').evaluate(form=>form.checkValidity()),false);
 await page.getByLabel('First name').fill('Sam');
 await page.getByLabel('Last name').fill('Rivera');
 await page.getByLabel('Email address').fill('sam@example.test');
 await page.getByLabel('Feedback',{exact:true}).fill('Example note');
 await click('Try submission');
 await page.getByText(/Nothing was sent/).waitFor();
 assert.equal(messages.length,0);
 await click('Clear');
 assert.equal(await page.getByLabel('Feedback',{exact:true}).inputValue(),'');
 await page.locator('header .wordmark').click();
 await page.setViewportSize({width:1280,height:900});
 await page.locator('#request-access').getByLabel('Email address').fill('pastor@shared.test');
 await click('Request access');
 await page.getByText(/Request received/).waitFor();
 assert.equal(messages.at(-1).To[0].Email,'admin@shared.test');
 await homeSignIn.click();
 await page.waitForURL(origin+'/login');
 await page.getByLabel('Email address').waitFor();
 await checkDarkPalette();
 await checkMarketing();
 await checkButton('main .marketing-button');
 await checkButton('header .marketing-button', true);
 await page.locator('header .marketing-button').click();
 await page.locator('#sign-in:focus').waitFor();
 await page.getByLabel('Email address').fill('admin@shared.test');
 await click('Send sign-in code');
 await page.getByLabel('Email code').waitFor();
 await page.goto(messages.at(-1).Text.split('\n')[1]);
 await page.waitForURL(origin+'/inbox');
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
 // Use the real report-scoped guest search, including mobile edge clamping.
 const write = async (path,data,method='POST') => {
  const response=await page.request.fetch(origin+'/api/'+path,{method,headers:{Origin:origin},data});
  assert.ok(response.ok(),path+' '+response.status());
  return response.json();
 };
 const project=await write('projects',{name:'Mention fixture'});
 await write('projects/'+project._id,{visitorFeedback:true},'PATCH');
 await write('visitor-feedback/'+project._id,{title:'Guest note',page:'https://fixture.test/',email:'guest@example.test'});
 const issue=await write('reports',{projectId:project._id,title:'Test mentions',page:'https://fixture.test/',environment:'production'});
 await page.setViewportSize({width:390,height:800});
 await page.goto(origin+'/inbox/'+issue._id,{waitUntil:'networkidle'});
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
 await page.goto(origin+'/inbox',{waitUntil:'networkidle'});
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
 assert.equal(page.url(),origin+'/inbox');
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
 await page.goto(origin+'/inbox',{waitUntil:'networkidle'});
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
 await page.waitForURL(origin+'/inbox');
 await page.getByRole('link',{name:'Projects',exact:true}).click();
 await page.waitForURL(origin+'/projects');
 await page.goto(origin,{waitUntil:'networkidle'});
 await homeSignIn.click();
 await page.waitForURL(origin+'/inbox');
 assert.ok(await session()===originalSession, 'navigating through Organizations must keep the session');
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
 await checkMarketing();
 await page.getByLabel('Email address').fill('volunteer@elsewhere.test');
 await click('Send sign-in code');
 await page.getByLabel('Email code').waitFor();
 await page.getByLabel('Email code').fill(messages.at(-1).Text.match(/one-time code: (\d{6})/)[1]);
 await click('Sign in');
 await page.getByRole('button',{name:'Join'}).waitFor();
 assert.equal(await page.locator('header .brand-link').getAttribute('href'),'/organizations');
 await fits();
 await click('Join');
 await page.waitForURL(origin+'/inbox');
 await page.waitForLoadState('networkidle');
 await checkAppHeader();
 await profile();
 assert.equal(await page.getByRole('menuitem',{name:'Organization settings'}).count(),0);
 await page.getByRole('menuitem',{name:'Profile settings'}).click();
 await page.waitForURL(origin+'/settings/profile');
 assert.equal(await page.locator('nav.settings-nav a[href="/settings/white-labeling"], nav.settings-nav a[href^="/settings/organization"]').count(),0);
 await fits();
 await page.getByRole('link',{name:'All feedback 0',exact:true}).click();
 await page.waitForURL(origin+'/inbox');
 await page.getByRole('link',{name:'Projects',exact:true}).click();
 await page.getByText('Sunday website',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'New project'}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS browser: homepage pins and responsive widths, public style guide, organization navigation, session resume, magic link, create, admin settings, branding, invite, logout, mobile code and join.');
} finally {
 await browser?.close();
 if (app.exitCode===null) { const done=new Promise(resolve=>app.once('exit',resolve)); app.kill('SIGTERM'); await done; }
 mail.close();
 await mongo.stop();
}
