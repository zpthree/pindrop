import test from 'node:test';
import assert from 'node:assert/strict';
import {grantsExtensionAccess,accessExpiry,approvalRules,approvedExtensionEmail} from '../src/lib/server/extension-access';
test('extension code defaults to 24 hours and accepts only the four requested durations',()=>{
 assert.equal(accessExpiry(undefined,0).getTime(),24*3600000);
 for(const hours of [1,24,72,168])assert.equal(accessExpiry(hours,500).getTime(),500+hours*3600000);
 for(const hours of [0,2,-1,169,'24',Infinity,null])assert.throws(()=>accessExpiry(hours,0));
});
test('extension approvals support exact normalized emails and domains, without sibling or subdomain access',()=>{
 const rules=approvalRules([' PERSON@EXAMPLE.TEST ','Team.test','@TEAM.TEST']);
 assert.deepEqual(rules,['person@example.test','@team.test']);
 assert.equal(approvedExtensionEmail('PERSON@example.test',rules),true);
 assert.equal(approvedExtensionEmail('other@example.test',rules),false);
 assert.equal(approvedExtensionEmail('other@team.test',rules),true);
 for(const email of ['other@sub.team.test','other@evilteam.test','other@team.test.evil','invalid'])assert.equal(approvedExtensionEmail(email,rules),false);
 for(const value of [[],['*'],['https://team.test'],['*.team.test'],['a@b@test.com'],['-team.test']])assert.throws(()=>approvalRules(value));
});

test('only recognized invitations and eligible legacy extension pages grant access',()=>{
 assert.equal(grantsExtensionAccess({}),true);
 assert.equal(grantsExtensionAccess({kind:'portal'}),true);
 assert.equal(grantsExtensionAccess({kind:'unknown'}),false);
 const page='/files/'+'a'.repeat(24)+'/?review=test#pin';
 const allows=(url:string)=>grantsExtensionAccess({kind:'review',reviewMode:'extension',reviewPages:[url]});
 assert.equal(allows(new URL(page,process.env.APP_ORIGIN||'http://localhost:5173').href),false);
 assert.equal(allows('https://outside.example.test'+page),true);
 assert.equal(allows('malformed'),false);
});
