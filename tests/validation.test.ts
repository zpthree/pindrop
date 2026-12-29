import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEmail,metadataInput,pdfPinInput, canonicalPage, strictOrigin, pinInput, screenshotPinInput, requireAdmin, reportFilter, reviewEmailHint, visitorEnvironment, feedbackViewInput} from '../src/lib/server/policy.js';
import {issueFilterQuery, resolveIssueFilters} from '../src/lib/app/feedback.js';
import {uploadType} from '../src/lib/server/uploads.js';

test('raster uploads enforce both the side and total pixel limits',()=>{
 const png=Buffer.from('89504e470d0a1a0a0000000d494844520000000000000000','hex');
 const image=(width:number,height:number)=>{
  png.writeUInt32BE(width,16);
  png.writeUInt32BE(height,20);
  return png;
 };
 assert.equal(uploadType(image(20000,3200)),'image/png');
 for(const [width,height] of [[0,1],[1,20001],[8001,8000],[65535,65535]]){
  assert.throws(()=>uploadType(image(width,height)),{status:400});
 }
 assert.equal(uploadType(Buffer.from('%PDF-1.4\n%%EOF')),'application/pdf');
});

test('strict origins and canonical page identity preserve query and drop hash; pins bounded; roles and filters',()=>{
 assert.equal(canonicalPage('https://EXAMPLE.test:443/path?x=1#pin'),'https://example.test/path?x=1');
 assert.equal(strictOrigin('https://example.test'),'https://example.test');
 for(const url of ['https://example.test/path','https://u:p@example.test','javascript:alert(1)','https://*.example.test']) assert.throws(()=>strictOrigin(url));
 assert.throws(()=>pinInput({selector:'div',x:1.1,y:0}));
 assert.deepEqual(pinInput({selector:'#target',x:.5,y:0}),{selector:'#target',x:.5,y:0});
 assert.throws(()=>requireAdmin({role:'member'})); requireAdmin({role:'admin'});
 assert.deepEqual(reportFilter(new URLSearchParams('projectId=123&status=open&assigneeId=456&q=bug')), {projectId:'123',status:'open',$or:[{assigneeIds:'456'},{assigneeId:'456'}],title:{$regex:'bug',$options:'i'}});
 assert.deepEqual(reportFilter(new URLSearchParams('assigneeIds=456,789')), {$or:[{assigneeIds:{$in:['456','789']}},{assigneeId:{$in:['456','789']}}]});
 assert.deepEqual(reportFilter(new URLSearchParams('status=unresolved')), {status:{$ne:'resolved'}});
 assert.deepEqual(reportFilter(new URLSearchParams('status=all')), {});
 assert.throws(()=>reportFilter(new URLSearchParams('status=invalid')));
});

test('file URLs preserve encoded drive paths without widening web origin validation',()=>{
 const file='file:///D:/Shared/Projects/2%20Guides/Catalogs/Sample%20catalog/2027/Sample%20catalog_%202027.pdf';
 assert.equal(canonicalPage(file),file);
 assert.equal(canonicalPage('file://server/share/My Document.pdf'),'file://server/share/My%20Document.pdf');
 assert.throws(()=>strictOrigin('file:///'));
 for(const url of ['javascript:alert(1)','data:text/html,test','ftp://server/file'])assert.throws(()=>canonicalPage(url));
});

test('PDF pins validate document identity, page number and normalized position',()=>{
 const pin={x:.2,y:.8,pageNumber:2,documentId:'a'.repeat(64)};
 assert.deepEqual(pdfPinInput(pin),pin);
 for(const patch of [{pageNumber:0},{pageNumber:1.5},{pageNumber:Infinity},{documentId:'bad'},{x:2},{y:NaN}])assert.throws(()=>pdfPinInput({...pin,...patch}));
});

test('title search accepts a complete title and ignores whitespace',()=>{
 const title='x'.repeat(200);
 assert.deepEqual(reportFilter(new URLSearchParams({q:title})),{title:{$regex:title,$options:'i'}});
 assert.deepEqual(reportFilter(new URLSearchParams({q:'   '})),{});
});

test('visitorEnvironment defaults to production and validates custom environments',()=>{
 assert.equal(visitorEnvironment(undefined),'production');
 assert.equal(visitorEnvironment(null),'production');
 assert.equal(visitorEnvironment(''),'production');
 assert.equal(visitorEnvironment('   '),'production');
 assert.equal(visitorEnvironment('  staging  '),'staging');
 assert.equal(visitorEnvironment('a'.repeat(80)),'a'.repeat(80));
 for(const bad of ['review','Review',' REVIEW ','x'.repeat(81),'bad\nenv',123,{}]){
  assert.throws(()=>visitorEnvironment(bad));
 }
});

test('feedbackViewInput normalizes and validates saved feedback filters',()=>{
 assert.equal(feedbackViewInput(undefined),null);
 assert.equal(feedbackViewInput(null),null);
 assert.equal(feedbackViewInput({}),null);
 assert.equal(feedbackViewInput({environment:'staging'}),null);
 assert.equal(feedbackViewInput({projectId:'',status:'unresolved',assigneeId:'',q:'   '}),null);
 assert.deepEqual(feedbackViewInput({projectId:' 123 ',status:'in_progress',assigneeId:' 456 ',q:' button '}),{
  projectId:'123',status:'in_progress',assigneeId:'456',q:'button'
 });
 assert.deepEqual(feedbackViewInput({status:'all'}),{projectId:'',status:'all',assigneeId:'',q:''});
 for(const bad of [[],'bad',{status:'invalid'},{projectId:123},{q:'x'.repeat(201)}]){
  assert.throws(()=>feedbackViewInput(bad));
 }
});

test('reviewEmailHint preserves unencoded plus signs and rejects invalid emails',()=>{
 assert.equal(reviewEmailHint(new URL('https://example.test/join/abc?email=zach+3@zachpatrick.com')),'zach+3@zachpatrick.com');
 assert.equal(reviewEmailHint(new URL('https://example.test/join/abc?foo=1&email=Zach%2B3%40Example.com&bar=2')),'zach+3@example.com');
 assert.equal(reviewEmailHint(new URL('https://example.test/join/abc?email=zach%203@zachpatrick.com')),'');
 assert.equal(reviewEmailHint(new URL('https://example.test/join/abc?email=not-an-email')),'');
 assert.equal(reviewEmailHint(new URL('https://example.test/join/abc?email=%ZZ')),'');
 assert.equal(reviewEmailHint(new URL('https://example.test/join/abc')),'');
});

test('selection bounds reject positive sizes at the edge even when addition rounds to one', () => {
 const area = { x: 1, y: 1, width: 1e-17, height: 1e-17 };
 assert.throws(() => pinInput({ selector: '#target', ...area }), /Invalid selection bounds/);
 assert.throws(() => screenshotPinInput(area), /Invalid selection bounds/);
});

test('rejects unsafe search, email and metadata input before persistence',()=>{
 assert.throws(()=>reportFilter(new URLSearchParams('q=a%00b')),{status:400});
 for(const c of ['\0','\n','\t','\x1f','\x7f'])assert.throws(()=>normalizeEmail(c+'a@example.test'),{status:400});
 for(const key of ['__proto__','prototype','constructor'])assert.throws(()=>metadataInput({[key]:1}),{status:400});
 assert.throws(()=>metadataInput({count:null,' count ':2}),{status:400});
 assert.deepEqual(metadataInput({'version.id':'abc'}),{'version.id':'abc'});
});

test('resolveIssueFilters and issueFilterQuery share URL and saved filter precedence',()=>{
 const saved={projectId:'proj1',status:'in_progress',assigneeId:'user1',q:'checkout'};
 assert.deepEqual(resolveIssueFilters(new URLSearchParams(),null),{projectId:'',status:'',assigneeId:'',q:''});
 assert.equal(issueFilterQuery(resolveIssueFilters(new URLSearchParams(),null)).toString(),'status=unresolved');
 assert.deepEqual(resolveIssueFilters(new URLSearchParams('page=2&comment=abc'),saved),saved);
 assert.deepEqual(resolveIssueFilters(null,saved),saved);
 assert.deepEqual(resolveIssueFilters(new URLSearchParams('projectId=proj2'),saved),{projectId:'proj2',status:'',assigneeId:'',q:''});
 assert.deepEqual(resolveIssueFilters(new URLSearchParams('status=unresolved&q=++hello++'),saved),{projectId:'',status:'',assigneeId:'',q:'hello'});
 assert.equal(resolveIssueFilters(new URLSearchParams({q:'x'.repeat(250)}),null).q.length,200);
 assert.equal(issueFilterQuery({projectId:'proj1',status:'all',assigneeId:'',q:'bug'}).toString(),'projectId=proj1&status=all&q=bug');
});
